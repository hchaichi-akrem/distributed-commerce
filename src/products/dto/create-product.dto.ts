import {
  IsString,
  IsNumber,
  IsPositive,
  IsInt,
  Min,
  IsOptional,
  IsBoolean,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateProductDto {
  @ApiProperty({
    type: String,
    description: 'Product display name',
    example: 'Running Shoes',
  })
  @IsString()
  @MaxLength(150)
  name: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Product details',
    example: 'Lightweight running shoes',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Unique stock keeping unit',
    example: 'SHOE-001',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  sku?: string;

  @ApiProperty({
    type: Number,
    description: 'Positive unit price',
    minimum: 0,
    exclusiveMinimum: true,
    example: 120,
  })
  @IsNumber()
  @IsPositive()
  price: number;

  @ApiProperty({ type: 'integer', description: 'Available units', example: 10 })
  @IsInt()
  @Min(0)
  stock: number;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Whether the product is active; defaults to true on creation',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({
    type: 'integer',
    description: 'Existing category ID',
    example: 1,
  })
  @IsInt()
  @IsPositive()
  categoryId: number;
}
