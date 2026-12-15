import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuthModule } from './auth.module.js';
import { AuthService } from './auth.service.js';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { createHash } from 'node:crypto';
import { PasswordResetDelivery } from './password-reset-delivery.service.js';

describe('AuthService', () => {
  let service: AuthService;
  let module: TestingModule;

  beforeEach(async () => {
    module = await Test.createTestingModule({
      imports: [AuthModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    service = module.get<AuthService>(AuthService);
  });

  describe('AuthService password management', () => {
    let service: AuthService;
    let module: TestingModule;
    let originalHash: string;

    const user = {
      id: 17,
      email: 'customer@example.com',
      password: '',
      isActive: true,
      role: 'CUSTOMER',
    };
    const newPassword = 'New-password-123';
    const changeDto = {
      currentPassword: 'Original-password-123',
      newPassword,
      confirmPassword: newPassword,
    };
    const resetDto = {
      token: 'ab'.repeat(32),
      newPassword,
      confirmPassword: newPassword,
    };
    const transaction = {
      user: { updateMany: vi.fn() },
      refreshToken: { updateMany: vi.fn() },
      passwordResetToken: { updateMany: vi.fn() },
    };
    const prisma = {
      user: { findUnique: vi.fn() },
      passwordResetToken: { create: vi.fn(), findUnique: vi.fn() },
      refreshToken: { create: vi.fn() },
      $transaction: vi.fn(
        async (work: (tx: typeof transaction) => Promise<unknown>) =>
          work(transaction),
      ),
    };
    const delivery = {
      ensureConfigured: vi.fn(),
      send: vi.fn(),
    };

    beforeAll(async () => {
      originalHash = await bcrypt.hash(changeDto.currentPassword, 12);
    });

    beforeEach(async () => {
      vi.clearAllMocks();
      user.password = originalHash;
      prisma.user.findUnique.mockResolvedValue(user);
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        id: 9,
        userId: user.id,
        user: { ...user },
        usedAt: null,
        expiresAt: new Date(Date.now() + 20 * 60 * 1000),
      });
      transaction.user.updateMany.mockResolvedValue({ count: 1 });
      transaction.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });
      transaction.refreshToken.updateMany.mockResolvedValue({ count: 2 });
      delivery.send.mockResolvedValue(undefined);

      module = await Test.createTestingModule({ imports: [AuthModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(PasswordResetDelivery)
        .useValue(delivery)
        .compile();
      service = module.get(AuthService);
    });

    afterEach(async () => {
      await module.close();
    });

    it('changes the password with bcrypt 12 and revokes refresh and reset tokens atomically', async () => {
      const result = await service.changePassword(user.id, changeDto);

      expect(result).toEqual({
        data: { message: 'Password changed successfully' },
      });
      expect(prisma.$transaction).toHaveBeenCalledOnce();
      const update = transaction.user.updateMany.mock.calls[0][0];
      expect(update.where).toEqual({
        id: user.id,
        password: originalHash,
        isActive: true,
      });
      expect(await bcrypt.compare(newPassword, update.data.password)).toBe(
        true,
      );
      expect(
        await bcrypt.compare(changeDto.currentPassword, update.data.password),
      ).toBe(false);
      expect(bcrypt.getRounds(update.data.password)).toBe(12);
      expect(Object.keys(update.data)).toEqual(['password']);
      expect(transaction.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(transaction.passwordResetToken.updateMany).toHaveBeenCalledWith({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: expect.any(Date) },
      });
    });

    it('rejects an incorrect current password without writing', async () => {
      await expect(
        service.changePassword(user.id, {
          ...changeDto,
          currentPassword: 'Wrong-password-123',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects confirmation mismatch for both password operations', async () => {
      await expect(
        service.changePassword(user.id, {
          ...changeDto,
          confirmPassword: 'wrong',
        }),
      ).rejects.toThrow('Passwords do not match');
      await expect(
        service.resetPassword({ ...resetDto, confirmPassword: 'wrong' }),
      ).rejects.toThrow('Passwords do not match');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects reusing the current password', async () => {
      await expect(
        service.changePassword(user.id, {
          ...changeDto,
          newPassword: changeDto.currentPassword,
          confirmPassword: changeDto.currentPassword,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a password change if the password changed concurrently', async () => {
      transaction.user.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.changePassword(user.id, changeDto),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(transaction.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('does not allow the old password to log in after a change', async () => {
      await service.changePassword(user.id, changeDto);
      const password: string =
        transaction.user.updateMany.mock.calls[0][0].data.password;
      prisma.user.findUnique.mockResolvedValue({ ...user, password });

      await expect(
        service.login({
          email: user.email,
          password: changeDto.currentPassword,
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('returns identical forgot-password responses for active, missing and inactive accounts', async () => {
      const existing = await service.forgotPassword({ email: user.email });
      prisma.user.findUnique.mockResolvedValueOnce(null);
      const missing = await service.forgotPassword({
        email: 'missing@example.com',
      });
      prisma.user.findUnique.mockResolvedValueOnce({
        ...user,
        isActive: false,
      });
      const inactive = await service.forgotPassword({ email: user.email });

      expect(existing).toEqual(missing);
      expect(existing).toEqual(inactive);
      expect(Object.keys(existing.data)).toEqual(['message']);
      expect(delivery.send).toHaveBeenCalledOnce();
      expect(delivery.ensureConfigured).toHaveBeenCalledTimes(3);
      expect(prisma.passwordResetToken.create).toHaveBeenCalledOnce();
    });

    it('stores only the SHA-256 hash and delivers a random token with a 20-minute expiry', async () => {
      const before = Date.now();
      await service.forgotPassword({ email: user.email });
      await service.forgotPassword({ email: user.email });
      const message = delivery.send.mock.calls[0][0];
      const stored = prisma.passwordResetToken.create.mock.calls[0][0].data;

      expect(message.token).toMatch(/^[a-f0-9]{64}$/);
      expect(message.token).not.toBe(delivery.send.mock.calls[1][0].token);
      expect(stored).toEqual({
        userId: user.id,
        tokenHash: createHash('sha256').update(message.token).digest('hex'),
        expiresAt: message.expiresAt,
      });
      expect(stored.expiresAt.getTime()).toBeGreaterThanOrEqual(
        before + 20 * 60 * 1000,
      );
      expect(stored.expiresAt.getTime()).toBeLessThanOrEqual(
        Date.now() + 20 * 60 * 1000,
      );
    });

    it('resets the password and conditionally consumes the token within the revocation transaction', async () => {
      await expect(service.resetPassword(resetDto)).resolves.toEqual({
        data: { message: 'Password reset successfully' },
      });
      expect(prisma.passwordResetToken.findUnique).toHaveBeenCalledWith({
        where: {
          tokenHash: createHash('sha256').update(resetDto.token).digest('hex'),
        },
        include: { user: true },
      });
      expect(prisma.$transaction).toHaveBeenCalledOnce();
      const update = transaction.user.updateMany.mock.calls[0][0];
      expect(update.where).toEqual({
        id: user.id,
        password: originalHash,
        isActive: true,
      });
      expect(await bcrypt.compare(newPassword, update.data.password)).toBe(
        true,
      );
      expect(bcrypt.getRounds(update.data.password)).toBe(12);
      expect(transaction.passwordResetToken.updateMany).toHaveBeenNthCalledWith(
        1,
        {
          where: { id: 9, usedAt: null, expiresAt: { gt: expect.any(Date) } },
          data: { usedAt: expect.any(Date) },
        },
      );
      expect(transaction.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it.each([
      ['missing', null],
      [
        'expired',
        { usedAt: null, expiresAt: new Date(0), user: { isActive: true } },
      ],
      [
        'already used',
        {
          usedAt: new Date(),
          expiresAt: new Date(Date.now() + 60_000),
          user: { isActive: true },
        },
      ],
      [
        'inactive account',
        {
          usedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
          user: { isActive: false },
        },
      ],
    ])('rejects a %s reset token without writing', async (_label, token) => {
      prisma.passwordResetToken.findUnique.mockResolvedValueOnce(token);
      await expect(service.resetPassword(resetDto)).rejects.toThrow(
        'Invalid or expired reset token',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a reset token consumed concurrently before revoking any refresh tokens', async () => {
      transaction.passwordResetToken.updateMany.mockResolvedValueOnce({
        count: 0,
      });
      await expect(service.resetPassword(resetDto)).rejects.toThrow(
        'Invalid or expired reset token',
      );
      expect(transaction.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a reset if another password update wins the race', async () => {
      transaction.user.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(service.resetPassword(resetDto)).rejects.toThrow(
        'Invalid or expired reset token',
      );
      expect(transaction.passwordResetToken.updateMany).not.toHaveBeenCalled();
      expect(transaction.refreshToken.updateMany).not.toHaveBeenCalled();
    });
  });

  afterEach(async () => {
    await module.close();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
