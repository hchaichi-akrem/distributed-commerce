import {
  Controller,
  Post,
  Patch,
  Body,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import {
  ApiDataResponse,
  ApiStandardResponses,
} from '../common/decorators/api-response.decorator.js';
import {
  AuthenticationResponseDto,
  MessageResponseDto,
  UserResponseDto,
} from '../common/swagger/response.dto.js';
import { Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';

interface AuthenticatedRequest extends Request {
  user: {
    userId: number;
    email: string;
    role: 'ADMIN' | 'CUSTOMER';
  };
}

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register a customer account' })
  @ApiDataResponse(UserResponseDto, {
    status: 201,
    description: 'Customer account created',
  })
  @ApiStandardResponses(409)
  register(@Body() registerDto: RegisterDto) {
    return this.authService.register(registerDto);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log in and issue access and refresh tokens' })
  @ApiDataResponse(AuthenticationResponseDto)
  @ApiStandardResponses(401)
  login(@Body() loginDto: LoginDto) {
    return this.authService.login(loginDto);
  }

  @Patch('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change password and revoke all refresh tokens' })
  @ApiDataResponse(MessageResponseDto, {
    example: { data: { message: 'Password changed successfully' } },
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid password, confirmation mismatch, or password reuse',
  })
  @ApiResponse({
    status: 401,
    description: 'JWT required or incorrect current password',
  })
  changePassword(
    @Req() req: AuthenticatedRequest,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.authService.changePassword(req.user.userId, dto);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request password reset instructions' })
  @ApiDataResponse(MessageResponseDto, {
    description: 'Same generic response for existing and nonexistent accounts',
    example: {
      data: {
        message:
          'If an account with that email exists, password reset instructions will be sent.',
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Invalid email' })
  @ApiResponse({
    status: 503,
    description: 'Password reset delivery is not configured for any account',
  })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password using a one-use reset token' })
  @ApiDataResponse(MessageResponseDto, {
    example: { data: { message: 'Password reset successfully' } },
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid password, confirmation mismatch, or invalid, expired or used token',
  })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotate refresh token and issue an access token',
    description:
      'Currently requires an access JWT in addition to the refresh token body.',
  })
  @ApiDataResponse(AuthenticationResponseDto)
  @ApiResponse({ status: 401, description: 'Invalid refresh token' })
  refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Log out and revoke a refresh token',
    description: 'Currently requires an access JWT. Revocation is idempotent.',
  })
  @ApiDataResponse(MessageResponseDto, {
    example: { data: { message: 'Logged out successfully' } },
  })
  logout(@Body() dto: RefreshTokenDto) {
    return this.authService.logout(dto.refreshToken);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log out from all devices' })
  @ApiDataResponse(MessageResponseDto, {
    example: { data: { message: 'Logged out from all devices successfully' } },
  })
  logoutAll(@Req() req: AuthenticatedRequest) {
    const userId = Number(req.user?.userId);
    return this.authService.logoutAll(userId);
  }
}
