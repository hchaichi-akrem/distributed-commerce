import {
  Controller,
  Body,
  Get,
  Param,
  Patch,
  ParseIntPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

import { UsersService } from './users.service.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { QueryUsersDto } from './dto/query-users.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { ChangeUserRoleDto } from './dto/change-user-role.dto.js';
import { UpdateUserStatusDto } from './dto/update-user-status.dto.js';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import {
  ApiDataResponse,
  ApiStandardResponses,
} from '../common/decorators/api-response.decorator.js';
import {
  UserDetailsResponseDto,
  UserResponseDto,
} from '../common/swagger/response.dto.js';
import { Roles } from '../auth/decorators/roles.decorator.js';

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

  @Get()
  @Roles('ADMIN')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'List users with filtering and pagination' })
  @ApiDataResponse(UserResponseDto, {
    paginated: true,
    example: {
      data: [
        {
          id: 1,
          email: 'john@example.com',
          firstName: 'John',
          lastName: 'Doe',
          role: 'CUSTOMER',
          isActive: true,
          createdAt: '2026-12-15T08:00:00.000Z',
        },
      ],
      meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
    },
  })
  @ApiStandardResponses(400, 401, 403)
  findAll(@Query() query: QueryUsersDto) {
    return this.usersService.findAll(query);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get the authenticated user profile' })
  @ApiDataResponse(UserResponseDto)
  @ApiStandardResponses(404)
  getProfile(@Req() req: AuthenticatedRequest) {
    return this.usersService.findProfile(req.user.userId);
  }

  @Patch('me')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Update the authenticated user profile',
    description:
      'Updates the authenticated user first and/or last name. The user ID is taken from the access token.',
  })
  @ApiBody({ type: UpdateUserDto })
  @ApiDataResponse(UserDetailsResponseDto, {
    example: {
      data: {
        id: 1,
        email: 'john@example.com',
        firstName: 'Jane',
        lastName: 'Smith',
        role: 'CUSTOMER',
        isActive: true,
        createdAt: '2026-12-15T08:00:00.000Z',
        updatedAt: '2026-12-15T08:30:00.000Z',
      },
    },
  })
  @ApiStandardResponses(400, 401, 404)
  updateOwnProfile(
    @Req() req: AuthenticatedRequest,
    @Body() dto: UpdateUserDto,
  ) {
    return this.usersService.updateOwnProfile(req.user.userId, dto);
  }

  @Get(':id')
  @Roles('ADMIN')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Get user details',
    description: 'Returns a user by ID without password or credential fields.',
  })
  @ApiParam({
    name: 'id',
    type: Number,
    description: 'User ID',
    example: 1,
  })
  @ApiDataResponse(UserDetailsResponseDto, {
    example: {
      data: {
        id: 1,
        email: 'john@example.com',
        firstName: 'John',
        lastName: 'Doe',
        role: 'CUSTOMER',
        isActive: true,
        createdAt: '2026-12-15T08:00:00.000Z',
        updatedAt: '2026-12-15T08:00:00.000Z',
      },
    },
  })
  @ApiStandardResponses(400, 401, 403, 404)
  getUser(@Param('id', ParseIntPipe) id: number) {
    return this.usersService.findOne(id);
  }

  @Patch(':id')
  @Roles('ADMIN')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Update user information',
    description: 'Updates a user first and/or last name.',
  })
  @ApiParam({
    name: 'id',
    type: Number,
    description: 'User ID',
    example: 1,
  })
  @ApiBody({ type: UpdateUserDto })
  @ApiDataResponse(UserDetailsResponseDto, {
    example: {
      data: {
        id: 1,
        email: 'john@example.com',
        firstName: 'Jane',
        lastName: 'Smith',
        role: 'CUSTOMER',
        isActive: true,
        createdAt: '2026-12-15T08:00:00.000Z',
        updatedAt: '2026-12-15T08:30:00.000Z',
      },
    },
  })
  @ApiStandardResponses(400, 401, 403, 404)
  updateUser(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserDto,
  ) {
    return this.usersService.update(id, dto);
  }

  @Patch(':id/role')
  @Roles('ADMIN')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Change a user role',
    description: 'Assigns the ADMIN or CUSTOMER role to a user.',
  })
  @ApiParam({
    name: 'id',
    type: Number,
    description: 'User ID',
    example: 1,
  })
  @ApiBody({ type: ChangeUserRoleDto })
  @ApiDataResponse(UserDetailsResponseDto, {
    example: {
      data: {
        id: 1,
        email: 'john@example.com',
        firstName: 'John',
        lastName: 'Doe',
        role: 'ADMIN',
        isActive: true,
        createdAt: '2026-12-15T08:00:00.000Z',
        updatedAt: '2026-12-15T08:30:00.000Z',
      },
    },
  })
  @ApiStandardResponses(400, 401, 403, 404)
  changeUserRole(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ChangeUserRoleDto,
  ) {
    return this.usersService.changeRole(id, dto);
  }

  @Patch(':id/status')
  @Roles('ADMIN')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Update user account status',
    description: 'Activates or deactivates a user account.',
  })
  @ApiParam({
    name: 'id',
    type: Number,
    description: 'User ID',
    example: 1,
  })
  @ApiBody({ type: UpdateUserStatusDto })
  @ApiDataResponse(UserDetailsResponseDto, {
    example: {
      data: {
        id: 2,
        email: 'jane@example.com',
        firstName: 'Jane',
        lastName: 'Smith',
        role: 'CUSTOMER',
        isActive: false,
        createdAt: '2026-12-15T08:00:00.000Z',
        updatedAt: '2026-12-15T08:30:00.000Z',
      },
    },
  })
  @ApiStandardResponses(400, 401, 403, 404)
  updateUserStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserStatusDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.usersService.updateStatus(id, dto.isActive, req.user.userId);
  }
}
