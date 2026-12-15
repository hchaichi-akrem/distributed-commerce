import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import type { UserRole } from '../generated/prisma/enums.js';
import {
  ApiDataResponse,
  ApiStandardResponses,
} from '../common/decorators/api-response.decorator.js';
import { FindNotificationsDto } from './dto/find-notifications.dto.js';
import { NotificationsService } from './notifications.service.js';
import { NotificationType } from '../generated/prisma/enums.js';

interface AuthenticatedRequest extends Request {
  user: { userId: number; role: UserRole };
}

class NotificationResponseDto {
  @ApiProperty({ type: 'integer', example: 1 })
  id: number;

  @ApiProperty({ type: 'integer', example: 2 })
  userId: number;

  @ApiProperty({
    enum: NotificationType,
    example: NotificationType.ORDER_CREATED,
  })
  type: NotificationType;

  @ApiProperty({ example: 'Order created' })
  title: string;

  @ApiProperty({ example: 'Order #1 was created successfully.' })
  message: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    example: { orderId: 1 },
  })
  data: Record<string, unknown> | null;

  @ApiProperty({ type: Boolean, example: false })
  isRead: boolean;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    nullable: true,
    example: null,
  })
  readAt: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-01-01T12:00:00.000Z',
  })
  createdAt: string;
}

class UnreadCountResponseDto {
  @ApiProperty({ type: 'integer', example: 3 })
  unreadCount: number;
}

class UpdatedCountResponseDto {
  @ApiProperty({ type: 'integer', example: 3 })
  updatedCount: number;
}

class DeletedCountResponseDto {
  @ApiProperty({ type: 'integer', example: 2 })
  deletedCount: number;
}

class DeletedResponseDto {
  @ApiProperty({ type: Boolean, example: true })
  deleted: boolean;
}

@ApiTags('Notifications')
@ApiBearerAuth('bearer')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @ApiOperation({
    summary: 'List my notifications',
    description: 'Lists notifications belonging to the authenticated JWT user.',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 10 })
  @ApiQuery({ name: 'isRead', required: false, type: Boolean, example: false })
  @ApiQuery({ name: 'type', required: false, enum: NotificationType })
  @ApiQuery({
    name: 'order',
    required: false,
    enum: ['asc', 'desc'],
    example: 'desc',
  })
  @ApiDataResponse(NotificationResponseDto, {
    paginated: true,
    example: {
      data: [
        {
          id: 1,
          userId: 2,
          type: 'ORDER_CREATED',
          title: 'Order created',
          message: 'Order #1 was created successfully.',
          data: { orderId: 1, status: 'PENDING' },
          isRead: false,
          readAt: null,
          createdAt: '2026-01-01T12:00:00.000Z',
        },
      ],
      meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
    },
  })
  @ApiStandardResponses(400, 401)
  findAll(
    @Req() req: AuthenticatedRequest,
    @Query() query: FindNotificationsDto,
  ) {
    return this.notificationsService.findAll(req.user.userId, query);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Get unread notification count' })
  @ApiDataResponse(UnreadCountResponseDto, {
    example: { data: { unreadCount: 3 } },
  })
  @ApiStandardResponses(401)
  getUnreadCount(@Req() req: AuthenticatedRequest) {
    return this.notificationsService.getUnreadCount(req.user.userId);
  }

  @Patch('read-all')
  @ApiOperation({ summary: 'Mark all notifications as read' })
  @ApiDataResponse(UpdatedCountResponseDto, {
    example: { data: { updatedCount: 3 } },
  })
  @ApiStandardResponses(401)
  markAllAsRead(@Req() req: AuthenticatedRequest) {
    return this.notificationsService.markAllAsRead(req.user.userId);
  }

  @Delete('read')
  @ApiOperation({ summary: 'Delete all read notifications' })
  @ApiDataResponse(DeletedCountResponseDto, {
    example: { data: { deletedCount: 2 } },
  })
  @ApiStandardResponses(401)
  deleteAllRead(@Req() req: AuthenticatedRequest) {
    return this.notificationsService.deleteAllRead(req.user.userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get notification details' })
  @ApiParam({ name: 'id', type: Number, example: 1 })
  @ApiDataResponse(NotificationResponseDto, {
    example: {
      data: {
        id: 1,
        userId: 2,
        type: 'ORDER_CREATED',
        title: 'Order created',
        message: 'Order #1 was created successfully.',
        data: { orderId: 1, status: 'PENDING' },
        isRead: false,
        readAt: null,
        createdAt: '2026-01-01T12:00:00.000Z',
      },
    },
  })
  @ApiStandardResponses(400, 401, 404)
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    this.validateId(id);
    return this.notificationsService.findOne(id, req.user.userId);
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark one notification as read' })
  @ApiParam({ name: 'id', type: Number, example: 1 })
  @ApiDataResponse(NotificationResponseDto, {
    example: {
      data: {
        id: 1,
        userId: 2,
        type: 'ORDER_CREATED',
        title: 'Order created',
        message: 'Order #1 was created successfully.',
        data: { orderId: 1, status: 'PENDING' },
        isRead: true,
        readAt: '2026-01-01T12:05:00.000Z',
        createdAt: '2026-01-01T12:00:00.000Z',
      },
    },
  })
  @ApiStandardResponses(400, 401, 404)
  markAsRead(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    this.validateId(id);
    return this.notificationsService.markAsRead(id, req.user.userId);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete one notification' })
  @ApiParam({ name: 'id', type: Number, example: 1 })
  @ApiDataResponse(DeletedResponseDto, {
    example: { data: { deleted: true } },
  })
  @ApiStandardResponses(400, 401, 404)
  deleteNotification(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    this.validateId(id);
    return this.notificationsService.deleteNotification(id, req.user.userId);
  }

  private validateId(id: number) {
    if (id < 1 || id > 2147483647) {
      throw new BadRequestException(
        'Notification ID must be a positive 32-bit integer',
      );
    }
  }
}
