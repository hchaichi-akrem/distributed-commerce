import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Roles } from '../auth/decorators/roles.decorator.js';
import {
  ApiDataResponse,
  ApiStandardResponses,
} from '../common/decorators/api-response.decorator.js';
import {
  MyOrderResponseDto,
  OrderDetailsResponseDto,
  OrderResponseDto,
  OrderStatusResponseDto,
  OrderStatusHistoryResponseDto,
} from '../common/swagger/response.dto.js';
import type { UserRole } from '../generated/prisma/enums.js';
import { CreateOrderDto } from './dto/create-order.dto.js';
import { QueryMyOrdersDto } from './dto/query-my-orders.dto.js';
import { QueryOrdersDto } from './dto/query-orders.dto.js';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto.js';
import { OrdersService } from './orders.service.js';

interface AuthenticatedRequest extends Request {
  user: { userId: number; email: string; role: UserRole };
}

@ApiTags('Orders')
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  @Roles('ADMIN')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'List all orders',
    description: 'Lists orders with optional status and customer filters.',
  })
  @ApiDataResponse(OrderDetailsResponseDto, {
    paginated: true,
    example: {
      data: [
        {
          id: 1,
          userId: 4,
          status: 'PENDING',
          totalAmount: '250',
          items: [
            {
              id: 1,
              productId: 1,
              quantity: 2,
              unitPrice: '125',
              subtotal: '250',
              product: { id: 1, name: 'Running Shoes', sku: 'SHOE-001' },
            },
          ],
          user: {
            id: 4,
            email: 'customer@example.com',
            firstName: 'John',
            lastName: 'Doe',
          },
          createdAt: '2026-01-01T12:00:00.000Z',
          updatedAt: '2026-01-01T12:00:00.000Z',
        },
      ],
      meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
    },
  })
  @ApiStandardResponses(400, 401, 403)
  findAll(@Query() query: QueryOrdersDto) {
    return this.ordersService.findAll(query);
  }

  @Get('my-orders')
  @Roles('CUSTOMER')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'List my orders',
    description:
      'Returns only the authenticated customer orders, with pagination and optional status filtering.',
  })
  @ApiDataResponse(MyOrderResponseDto, {
    paginated: true,
    example: {
      data: [
        {
          id: 1,
          status: 'PENDING',
          totalAmount: '250',
          items: [
            {
              id: 1,
              productId: 1,
              quantity: 2,
              unitPrice: '125',
              subtotal: '250',
              product: { id: 1, name: 'Running Shoes', sku: 'SHOE-001' },
            },
          ],
          createdAt: '2026-01-01T12:00:00.000Z',
          updatedAt: '2026-01-01T12:00:00.000Z',
        },
      ],
      meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
    },
  })
  @ApiStandardResponses(400, 401, 403)
  findMyOrders(
    @Req() req: AuthenticatedRequest,
    @Query() query: QueryMyOrdersDto,
  ) {
    return this.ordersService.findMyOrders(req.user.userId, query);
  }

  @Get(':id')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Get order details',
    description:
      'Customers can view their own orders; administrators can view any order.',
  })
  @ApiParam({
    name: 'id',
    schema: { type: 'integer', minimum: 1, maximum: 2147483647 },
    example: 1,
  })
  @ApiDataResponse(OrderDetailsResponseDto, {
    example: {
      data: {
        id: 1,
        userId: 2,
        status: 'PENDING',
        totalAmount: '250',
        items: [
          {
            id: 1,
            productId: 1,
            quantity: 2,
            unitPrice: '125',
            subtotal: '250',
            product: { id: 1, name: 'Running Shoes', sku: 'SHOE-001' },
          },
        ],
        user: {
          id: 2,
          email: 'customer@example.com',
          firstName: 'John',
          lastName: 'Doe',
        },
        createdAt: '2026-01-01T12:00:00.000Z',
        updatedAt: '2026-01-01T12:00:00.000Z',
      },
    },
  })
  @ApiStandardResponses(400, 401, 403, 404)
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    if (id < 1 || id > 2147483647) {
      throw new BadRequestException(
        'Order ID must be a positive 32-bit integer',
      );
    }
    return this.ordersService.findOne(id, req.user.userId, req.user.role);
  }

  @Get(':id/history')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Get order status history',
    description:
      'Customers can view their own order history; administrators can view any order history. Existing orders have a baseline snapshot.',
  })
  @ApiParam({
    name: 'id',
    schema: { type: 'integer', minimum: 1, maximum: 2147483647 },
    example: 1,
  })
  @ApiDataResponse(OrderStatusHistoryResponseDto, {
    array: true,
    example: {
      data: [
        {
          id: 1,
          orderId: 1,
          status: 'PENDING',
          changedBy: 4,
          createdAt: '2026-01-01T12:00:00.000Z',
          changedByUser: { id: 4, firstName: 'John', lastName: 'Doe' },
        },
      ],
    },
  })
  @ApiStandardResponses(400, 401, 403, 404)
  findHistory(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    if (id < 1 || id > 2147483647) {
      throw new BadRequestException(
        'Order ID must be a positive 32-bit integer',
      );
    }
    return this.ordersService.findHistory(id, req.user.userId, req.user.role);
  }

  @Patch(':id/status')
  @Roles('ADMIN')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Update order status',
    description:
      'Updates an order using the allowed status transitions. Cancellation restores stock.',
  })
  @ApiParam({
    name: 'id',
    schema: { type: 'integer', minimum: 1, maximum: 2147483647 },
    example: 1,
  })
  @ApiBody({ type: UpdateOrderStatusDto })
  @ApiDataResponse(OrderStatusResponseDto, {
    example: {
      data: {
        id: 1,
        userId: 2,
        status: 'CONFIRMED',
        totalAmount: '250',
        createdAt: '2026-01-01T12:00:00.000Z',
        updatedAt: '2026-01-02T12:00:00.000Z',
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid input or status transition',
  })
  @ApiResponse({
    status: 409,
    description: 'Order status changed concurrently or a paid order cannot be cancelled',
  })
  @ApiStandardResponses(401, 403, 404)
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateOrderStatusDto,
    @Req() req: AuthenticatedRequest,
  ) {
    if (id < 1 || id > 2147483647) {
      throw new BadRequestException(
        'Order ID must be a positive 32-bit integer',
      );
    }
    return this.ordersService.updateStatus(id, dto.status, req.user.userId);
  }

  @Patch(':id/cancel')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Cancel an order',
    description:
      'Customers can cancel their own pending orders; administrators can cancel pending or confirmed orders. Stock is restored atomically.',
  })
  @ApiParam({
    name: 'id',
    schema: { type: 'integer', minimum: 1, maximum: 2147483647 },
    example: 1,
  })
  @ApiDataResponse(OrderStatusResponseDto, {
    example: {
      data: {
        id: 1,
        userId: 2,
        status: 'CANCELLED',
        totalAmount: '250',
        createdAt: '2026-01-01T12:00:00.000Z',
        updatedAt: '2026-01-02T12:00:00.000Z',
      },
    },
  })
  @ApiResponse({
    status: 409,
    description: 'Order is paid, no longer cancellable, or stock cannot be restored',
  })
  @ApiStandardResponses(400, 401, 403, 404)
  cancelOrder(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    if (id < 1 || id > 2147483647) {
      throw new BadRequestException(
        'Order ID must be a positive 32-bit integer',
      );
    }
    return this.ordersService.cancelOrder(id, req.user.userId, req.user.role);
  }

  @Post()
  @Roles('CUSTOMER')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Create an order',
    description:
      'Reserves stock and creates a pending order using database prices and the authenticated customer.',
  })
  @ApiBody({ type: CreateOrderDto })
  @ApiDataResponse(OrderResponseDto, {
    status: 201,
    description: 'Order created',
    example: {
      data: {
        id: 1,
        userId: 2,
        status: 'PENDING',
        totalAmount: '250',
        items: [
          {
            id: 1,
            productId: 1,
            quantity: 2,
            unitPrice: '100',
            subtotal: '200',
          },
          { id: 2, productId: 3, quantity: 1, unitPrice: '50', subtotal: '50' },
        ],
        createdAt: '2026-01-01T12:00:00.000Z',
        updatedAt: '2026-01-01T12:00:00.000Z',
      },
    },
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid input, inactive product, insufficient stock, or amount exceeds the supported limit',
  })
  @ApiStandardResponses(401, 403, 404)
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreateOrderDto) {
    return this.ordersService.create(req.user.userId, dto);
  }
}
