import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, Min, MaxLength } from 'class-validator';

export class AdjustStockDto {
  @ApiProperty({ type: 'integer', minimum: 0, maximum: 2147483647, example: 25 })
  @IsInt()
  @Min(0)
  @Max(2147483647)
  targetQuantity: number;

  @ApiProperty({ type: String, example: 'Cycle count correction' })
  @IsString()
  @MaxLength(500)
  reason: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, maximum: 2147483647, example: 5 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  lowStockThreshold?: number;
}
