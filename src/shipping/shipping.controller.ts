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
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../auth/decorators/public.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { UserRole } from '../generated/prisma/enums.js';
import { CreateShipmentDto } from './dto/create-shipment.dto.js';
import { QueryShipmentsDto } from './dto/query-shipments.dto.js';
import { UpdateShipmentDto } from './dto/update-shipment.dto.js';
import { UpdateShipmentStatusDto } from './dto/update-shipment-status.dto.js';
import { ShippingService } from './shipping.service.js';

interface AuthenticatedRequest extends Request {
  user: { userId: number; email: string; role: UserRole };
}

@ApiTags('Shipping')
@Controller('shipping')
export class ShippingController {
  constructor(private readonly shippingService: ShippingService) {}

  @Post()
  @Roles('ADMIN')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Create shipment', description: 'Creates a shipment for an eligible order.' })
  @ApiBody({ type: CreateShipmentDto })
  @ApiResponse({
    status: 201,
    description: 'Shipment created',
    content: { 'application/json': { schema: { type: 'object' }, example: { data: { id: 1, orderId: 8, trackingNumber: 'SHP-0123456789ABCDEF', carrier: 'DHL', status: 'PENDING' } } } },
  })
  @ApiResponse({ status: 400, description: 'Invalid input or order is not eligible' })
  @ApiResponse({ status: 401, description: 'Unauthenticated' })
  @ApiResponse({ status: 403, description: 'Administrator role required' })
  @ApiResponse({ status: 409, description: 'Order already has a shipment or tracking collision' })
  create(@Body() dto: CreateShipmentDto, @Req() req: AuthenticatedRequest) {
    return this.shippingService.create(dto, req.user.userId);
  }

  @Get()
  @Roles('ADMIN')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'List shipments' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'search', required: false, type: String })
  @ApiQuery({ name: 'orderId', required: false, type: Number })
  @ApiQuery({ name: 'carrier', required: false, type: String })
  @ApiQuery({ name: 'status', required: false, type: String })
  @ApiQuery({ name: 'order', required: false, enum: ['asc', 'desc'] })
  @ApiResponse({
    status: 200,
    content: { 'application/json': { schema: { type: 'object' }, example: { data: [], meta: { total: 0, page: 1, limit: 10, totalPages: 0 } } } },
  })
  findAll(@Query() query: QueryShipmentsDto) {
    return this.shippingService.findAll(query);
  }

  @Get('track/:trackingNumber')
  @Public()
  @ApiOperation({ summary: 'Public shipment tracking', description: 'Returns only safe tracking information.' })
  @ApiParam({ name: 'trackingNumber', example: 'SHP-0123456789ABCDEF' })
  @ApiResponse({
    status: 200,
    content: { 'application/json': { schema: { type: 'object' }, example: { data: { trackingNumber: 'SHP-0123456789ABCDEF', carrier: 'DHL', status: 'IN_TRANSIT', estimatedDeliveryAt: null, shippedAt: null, deliveredAt: null } } } },
  })
  track(@Param('trackingNumber') trackingNumber: string) {
    return this.shippingService.track(trackingNumber);
  }

  @Get('orders/:orderId')
  @Roles('ADMIN', 'CUSTOMER')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Get shipment for order' })
  @ApiParam({ name: 'orderId', type: Number, example: 8 })
  @ApiResponse({ status: 200, content: { 'application/json': { schema: { type: 'object' }, example: { data: { id: 1, orderId: 8, trackingNumber: 'SHP-0123456789ABCDEF', status: 'PENDING' } } } } })
  findForOrder(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Req() req: AuthenticatedRequest,
  ) {
    this.validateId(orderId, 'Order');
    return this.shippingService.findForOrder(orderId, req.user.userId, req.user.role);
  }

  @Get(':id/history')
  @Roles('ADMIN', 'CUSTOMER')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Get shipment history' })
  @ApiParam({ name: 'id', type: Number, example: 1 })
  @ApiResponse({ status: 200, content: { 'application/json': { schema: { type: 'object' }, example: { data: [] } } } })
  getHistory(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    this.validateId(id, 'Shipment');
    return this.shippingService.getHistory(id, req.user.userId, req.user.role);
  }

  @Get(':id')
  @Roles('ADMIN')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Get shipment by ID' })
  @ApiParam({ name: 'id', type: Number, example: 1 })
  @ApiResponse({ status: 200, content: { 'application/json': { schema: { type: 'object' }, example: { data: { id: 1, orderId: 8, trackingNumber: 'SHP-0123456789ABCDEF', status: 'PENDING' } } } } })
  findOne(@Param('id', ParseIntPipe) id: number) {
    this.validateId(id, 'Shipment');
    return this.shippingService.findOne(id);
  }

  @Patch(':id/status')
  @Roles('ADMIN')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Update shipment status' })
  @ApiParam({ name: 'id', type: Number, example: 1 })
  @ApiBody({ type: UpdateShipmentStatusDto })
  @ApiResponse({ status: 200, content: { 'application/json': { schema: { type: 'object' }, example: { data: { id: 1, status: 'IN_TRANSIT' } } } } })
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateShipmentStatusDto,
    @Req() req: AuthenticatedRequest,
  ) {
    this.validateId(id, 'Shipment');
    return this.shippingService.updateStatus(id, dto, req.user.userId);
  }

  @Patch(':id')
  @Roles('ADMIN')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Update shipment information' })
  @ApiParam({ name: 'id', type: Number, example: 1 })
  @ApiBody({ type: UpdateShipmentDto })
  @ApiResponse({ status: 200, content: { 'application/json': { schema: { type: 'object' }, example: { data: { id: 1, carrier: 'FedEx', status: 'PENDING' } } } } })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateShipmentDto,
  ) {
    this.validateId(id, 'Shipment');
    return this.shippingService.update(id, dto);
  }

  private validateId(id: number, label: string) {
    if (id < 1 || id > 2147483647) {
      throw new BadRequestException(`${label} ID must be a positive 32-bit integer`);
    }
  }
}
