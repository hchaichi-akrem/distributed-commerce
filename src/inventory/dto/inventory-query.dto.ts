import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class InventoryQueryDto {
  @ApiPropertyOptional({ type: 'integer', default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page = 1;

  @ApiPropertyOptional({ type: 'integer', default: 10 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit = 10;

  @ApiPropertyOptional({ type: String, example: 'SHOE' }) @IsOptional() @IsString()
  search?: string;

  @ApiPropertyOptional({ type: Boolean, example: false }) @IsOptional()
  @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value)
  @IsBoolean()
  lowStock?: boolean;

  @ApiPropertyOptional({ enum: ['updatedAt', 'quantity', 'reservedQuantity', 'lowStockThreshold'], default: 'updatedAt' })
  @IsOptional() @IsIn(['updatedAt', 'quantity', 'reservedQuantity', 'lowStockThreshold'])
  sortBy: 'updatedAt' | 'quantity' | 'reservedQuantity' | 'lowStockThreshold' = 'updatedAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional() @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc' = 'desc';
}
