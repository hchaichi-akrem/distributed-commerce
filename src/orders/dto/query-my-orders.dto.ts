import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { OrderStatus } from '../../generated/prisma/enums.js';

export class QueryMyOrdersDto {
  @ApiPropertyOptional({
    type: 'integer',
    description: 'One-based page number',
    minimum: 1,
    maximum: Math.floor(Number.MAX_SAFE_INTEGER / 100),
    default: 1,
    example: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(Math.floor(Number.MAX_SAFE_INTEGER / 100))
  page = 1;

  @ApiPropertyOptional({
    type: 'integer',
    description: 'Orders per page (1-100)',
    minimum: 1,
    maximum: 100,
    default: 10,
    example: 10,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 10;

  @ApiPropertyOptional({
    enum: OrderStatus,
    description: 'Filter by order status',
    example: OrderStatus.PENDING,
  })
  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;

  @ApiPropertyOptional({
    type: String,
    description: 'Sort field',
    enum: ['createdAt', 'totalAmount'],
    default: 'createdAt',
    example: 'createdAt',
  })
  @IsOptional()
  @IsIn(['createdAt', 'totalAmount'])
  sortBy: 'createdAt' | 'totalAmount' = 'createdAt';

  @ApiPropertyOptional({
    type: String,
    description: 'Sort direction',
    enum: ['asc', 'desc'],
    default: 'desc',
    example: 'desc',
  })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc' = 'desc';
}
