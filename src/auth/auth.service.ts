import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';

import * as bcrypt from 'bcrypt';
import { randomBytes, createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { JwtService } from '@nestjs/jwt';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { PasswordResetDelivery } from './password-reset-delivery.service.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly passwordResetDelivery: PasswordResetDelivery,
  ) {}

  async register(registerDto: RegisterDto) {
    const existingUser = await this.prisma.user.findUnique({
      where: {
        email: registerDto.email,
      },
    });

    if (existingUser) {
      throw new ConflictException('Email already registered');
    }

    const hashedPassword = await bcrypt.hash(registerDto.password, 12);

    const user = await this.prisma.user.create({
      data: {
        email: registerDto.email,
        password: hashedPassword,
        firstName: registerDto.firstName,
        lastName: registerDto.lastName,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });

    return {
      data: user,
    };
  }

  async login(loginDto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: loginDto.email },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const isPasswordValid = await bcrypt.compare(
      loginDto.password,
      user.password,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid credentials');
    }
    const refreshToken = this.generateRefreshToken();

    const tokenHash = this.hashToken(refreshToken);

    await this.prisma.refreshToken.create({
      data: {
        tokenHash,
        userId: user.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
    });

    return {
      data: {
        accessToken,
        refreshToken,
        tokenType: 'Bearer',
      },
    };
  }

  private generateRefreshToken(): string {
    return randomBytes(64).toString('hex');
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async refresh(refreshToken: string) {
    const tokenHash = this.hashToken(refreshToken);

    const storedToken = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    const now = new Date();

    if (
      !storedToken ||
      storedToken.revokedAt ||
      storedToken.expiresAt <= now ||
      !storedToken.user.isActive
    ) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    // Generate a new refresh token
    const newRefreshToken = this.generateRefreshToken();
    const newTokenHash = this.hashToken(newRefreshToken);

    // Atomically revoke the old token and save the new one
    await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({
        where: {
          id: storedToken.id,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          revokedAt: now,
        },
      });

      if (revoked.count !== 1) {
        throw new UnauthorizedException('Invalid refresh token');
      }

      await tx.refreshToken.create({
        data: {
          tokenHash: newTokenHash,
          userId: storedToken.userId,
          expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
        },
      });
    });

    const accessToken = await this.jwtService.signAsync({
      sub: storedToken.user.id,
      email: storedToken.user.email,
      role: storedToken.user.role,
    });

    return {
      data: {
        accessToken,
        refreshToken: newRefreshToken,
        tokenType: 'Bearer',
      },
    };
  }

  async logout(refreshToken: string) {
    const tokenHash = this.hashToken(refreshToken);

    await this.prisma.refreshToken.updateMany({
      where: {
        tokenHash,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    return {
      data: {
        message: 'Logged out successfully',
      },
    };
  }

  async logoutAll(userId: number) {
    await this.prisma.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    return {
      data: {
        message: 'Logged out from all devices successfully',
      },
    };
  }

  async changePassword(userId: number, dto: ChangePasswordDto) {
    this.validatePasswordConfirmation(dto);

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (
      !user ||
      !user.isActive ||
      !(await bcrypt.compare(dto.currentPassword, user.password))
    ) {
      throw new UnauthorizedException('Incorrect current password');
    }

    if (await bcrypt.compare(dto.newPassword, user.password)) {
      throw new BadRequestException(
        'New password must differ from the current password',
      );
    }

    const password = await bcrypt.hash(dto.newPassword, 12);

    await this.prisma.$transaction(async (tx) => {
      // The old hash prevents a concurrent password update from being overwritten.
      const updated = await tx.user.updateMany({
        where: { id: userId, password: user.password, isActive: true },
        data: { password },
      });

      if (updated.count !== 1) {
        throw new UnauthorizedException('Incorrect current password');
      }

      const now = new Date();
      await tx.passwordResetToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: now },
      });
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
    });

    return { data: { message: 'Password changed successfully' } };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    // Fail identically for every email if no delivery adapter is configured.
    this.passwordResetDelivery.ensureConfigured();

    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (user?.isActive) {
      const token = randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 20 * 60 * 1000);

      await this.prisma.passwordResetToken.create({
        data: {
          tokenHash: this.hashToken(token),
          userId: user.id,
          expiresAt,
        },
      });

      await this.passwordResetDelivery.send({
        email: user.email,
        token,
        expiresAt,
      });
    }

    return {
      data: {
        message:
          'If an account with that email exists, password reset instructions will be sent.',
      },
    };
  }

  async resetPassword(dto: ResetPasswordDto) {
    this.validatePasswordConfirmation(dto);

    const storedToken = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: this.hashToken(dto.token) },
      include: { user: true },
    });

    if (
      !storedToken ||
      storedToken.usedAt ||
      storedToken.expiresAt <= new Date() ||
      !storedToken.user.isActive
    ) {
      throw new BadRequestException('Invalid or expired reset token');
    }

    const password = await bcrypt.hash(dto.newPassword, 12);

    await this.prisma.$transaction(async (tx) => {
      // Lock the user first, consistently with changePassword, before consuming tokens.
      const updated = await tx.user.updateMany({
        where: {
          id: storedToken.userId,
          password: storedToken.user.password,
          isActive: true,
        },
        data: { password },
      });

      if (updated.count !== 1) {
        throw new BadRequestException('Invalid or expired reset token');
      }

      const now = new Date();
      const consumed = await tx.passwordResetToken.updateMany({
        where: {
          id: storedToken.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });

      if (consumed.count !== 1) {
        throw new BadRequestException('Invalid or expired reset token');
      }

      await tx.passwordResetToken.updateMany({
        where: { userId: storedToken.userId, usedAt: null },
        data: { usedAt: now },
      });
      await tx.refreshToken.updateMany({
        where: { userId: storedToken.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    });

    return { data: { message: 'Password reset successfully' } };
  }

  private validatePasswordConfirmation(dto: {
    newPassword: string;
    confirmPassword: string;
  }): void {
    if (dto.newPassword !== dto.confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }
  }

  async cleanupRefreshTokens() {
    const result = await this.prisma.refreshToken.deleteMany({
      where: {
        OR: [
          {
            expiresAt: {
              lt: new Date(),
            },
          },
          {
            revokedAt: {
              not: null,
            },
          },
        ],
      },
    });

    return {
      data: {
        deletedCount: result.count,
      },
    };
  }
}
