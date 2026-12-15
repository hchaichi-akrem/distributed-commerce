import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { QueryMyOrdersDto } from './query-my-orders.dto.js';

export class QueryOrdersDto extends QueryMyOrdersDto {
  @ApiPropertyOptional({
    type: 'integer',
    description: 'Filter by customer ID',
    minimum: 1,
    maximum: 2147483647,
    example: 4,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  userId?: number;
}
