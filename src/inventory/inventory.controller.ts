import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  Body,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { ApiDataResponse, ApiStandardResponses } from '../common/decorators/api-response.decorator.js';
import { InventoryQueryDto } from './dto/inventory-query.dto.js';
import { RestockDto } from './dto/restock.dto.js';
import { AdjustStockDto } from './dto/adjust-stock.dto.js';
import { InventoryResponseDto } from './dto/inventory-response.dto.js';
import { InventoryService } from './inventory.service.js';
import type { UserRole } from '../generated/prisma/enums.js';

interface AuthenticatedRequest extends Request {
  user: { userId: number; role: UserRole };
}

@ApiTags('Inventory')
@Controller('inventory')
@Roles('ADMIN')
@ApiBearerAuth('bearer')
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Get()
  @ApiOperation({ summary: 'List inventory' })
  @ApiDataResponse(InventoryResponseDto, { paginated: true })
  @ApiStandardResponses(400, 401, 403)
  findAll(@Query() query: InventoryQueryDto) {
    return this.inventoryService.findAll(query);
  }

  @Get('low-stock')
  @ApiOperation({ summary: 'List low-stock inventory' })
  @ApiDataResponse(InventoryResponseDto, { paginated: true })
  @ApiStandardResponses(400, 401, 403)
  lowStock(@Query() query: InventoryQueryDto) {
    query.lowStock = true;
    return this.inventoryService.findAll(query);
  }

  @Get(':productId')
  @ApiParam({ name: 'productId', type: Number, example: 1 })
  @ApiOperation({ summary: 'Get inventory for a product' })
  @ApiDataResponse(InventoryResponseDto)
  @ApiStandardResponses(400, 401, 403, 404)
  findOne(@Param('productId', ParseIntPipe) productId: number) {
    this.validateProductId(productId);
    return this.inventoryService.findOne(productId);
  }

  @Post(':productId/restock')
  @ApiParam({ name: 'productId', type: Number, example: 1 })
  @ApiOperation({ summary: 'Restock a product' })
  @ApiDataResponse(InventoryResponseDto)
  @ApiStandardResponses(400, 401, 403, 404, 409)
  restock(
    @Param('productId', ParseIntPipe) productId: number,
    @Body() dto: RestockDto,
    @Req() req: AuthenticatedRequest,
  ) {
    this.validateProductId(productId);
    return this.inventoryService.restock(productId, dto.quantity, req.user.userId);
  }

  @Post(':productId/adjust')
  @ApiParam({ name: 'productId', type: Number, example: 1 })
  @ApiOperation({ summary: 'Adjust physical stock' })
  @ApiDataResponse(InventoryResponseDto)
  @ApiStandardResponses(400, 401, 403, 404, 409)
  adjust(
    @Param('productId', ParseIntPipe) productId: number,
    @Body() dto: AdjustStockDto,
    @Req() req: AuthenticatedRequest,
  ) {
    this.validateProductId(productId);
    return this.inventoryService.adjustStock(
      productId,
      dto.targetQuantity,
      dto.reason,
      req.user.userId,
      dto.lowStockThreshold,
    );
  }

  @Get(':productId/movements')
  @ApiParam({ name: 'productId', type: Number, example: 1 })
  @ApiOperation({ summary: 'Get stock movement history' })
  @ApiDataResponse(Object, { paginated: true })
  @ApiStandardResponses(400, 401, 403, 404)
  movements(
    @Param('productId', ParseIntPipe) productId: number,
    @Query('page') page = '1',
    @Query('limit') limit = '10',
  ) {
    this.validateProductId(productId);
    const pageNumber = Number(page);
    const limitNumber = Number(limit);
    if (!Number.isInteger(pageNumber) || pageNumber < 1 ||
        !Number.isInteger(limitNumber) || limitNumber < 1 || limitNumber > 100) {
      throw new BadRequestException('Invalid pagination parameters');
    }
    return this.inventoryService.getMovements(productId, pageNumber, limitNumber);
  }

  private validateProductId(productId: number) {
    if (productId < 1 || productId > 2147483647) {
      throw new BadRequestException('Product ID must be a positive 32-bit integer');
    }
  }
}
