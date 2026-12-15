import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';

import { UsersService } from './users.service.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiDataResponse,
  ApiStandardResponses,
} from '../common/decorators/api-response.decorator.js';
import { UserResponseDto } from '../common/swagger/response.dto.js';

interface AuthenticatedRequest extends Request {
  user: {
    userId: number;
    email: string;
    role: 'ADMIN' | 'CUSTOMER';
  };
}

@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get the authenticated user profile' })
  @ApiDataResponse(UserResponseDto)
  @ApiStandardResponses(404)
  getProfile(@Req() req: AuthenticatedRequest) {
    return this.usersService.findOne(req.user.userId);
  }
}
