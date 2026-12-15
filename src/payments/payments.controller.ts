import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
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
import { PaymentResponseDto } from '../common/swagger/response.dto.js';
import type { UserRole } from '../generated/prisma/enums.js';
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import { PaymentsService } from './payments.service.js';

interface AuthenticatedRequest extends Request {
  user: { userId: number; role: UserRole };
}

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post()
  @Roles('CUSTOMER')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Initiate payment',
    description:
      'Creates a payment for the customer order when pending or confirmed. Card processing is simulated and must be explicitly enabled outside production; cash on delivery remains pending.',
  })
  @ApiBody({ type: CreatePaymentDto })
  @ApiDataResponse(PaymentResponseDto, {
    status: 201,
    example: {
      data: {
        id: 1,
        orderId: 1,
        amount: '250',
        status: 'PENDING',
        method: 'CASH_ON_DELIVERY',
        transactionReference: null,
        createdAt: '2026-01-01T12:00:00.000Z',
        updatedAt: '2026-01-01T12:00:00.000Z',
      },
    },
  })
  @ApiResponse({
    status: 409,
    description: 'Order is ineligible or already has a payment',
  })
  @ApiResponse({
    status: 503,
    description: 'Simulated card payments are disabled or misconfigured',
  })
  @ApiStandardResponses(400, 401, 403, 404)
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreatePaymentDto) {
    return this.paymentsService.create(req.user.userId, dto);
  }

  @Get(':id')
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Get payment details',
    description:
      'Customers can view their own payment; administrators can view any payment.',
  })
  @ApiParam({
    name: 'id',
    schema: { type: 'integer', minimum: 1, maximum: 2147483647 },
    example: 1,
  })
  @ApiDataResponse(PaymentResponseDto)
  @ApiStandardResponses(400, 401, 403, 404)
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    if (id < 1 || id > 2147483647) {
      throw new BadRequestException(
        'Payment ID must be a positive 32-bit integer',
      );
    }
    return this.paymentsService.findOne(id, req.user.userId, req.user.role);
  }
}
