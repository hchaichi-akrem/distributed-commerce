import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  Max,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

@ValidatorConstraint({ name: 'isMinPriceLessThanMaxPrice', async: false })
export class IsMinPriceLessThanMaxPrice implements ValidatorConstraintInterface {
  validate(minPrice: number, args: ValidationArguments) {
    const object = args.object as QueryProductsDto;

    if (minPrice === undefined || object.maxPrice === undefined) {
      return true;
    }

    return minPrice <= object.maxPrice;
  }

  defaultMessage() {
    return 'minPrice must be less than or equal to maxPrice';
  }
}

export class QueryProductsDto {
  @ApiPropertyOptional({
    type: String,
    description: 'Case-insensitive search in product names',
    example: 'shoe',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Filter active or inactive products',
    example: true,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: Number,
    description: 'Inclusive minimum price; must not exceed maxPrice',
    example: 10,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Validate(IsMinPriceLessThanMaxPrice)
  minPrice?: number;

  @ApiPropertyOptional({
    type: Number,
    description: 'Inclusive maximum price',
    example: 200,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxPrice?: number;

  @ApiPropertyOptional({
    type: 'integer',
    description: 'One-based page number',
    default: 1,
    example: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({
    type: 'integer',
    description: 'Products per page (1-100)',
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
    type: String,
    description: 'Sort field',
    enum: ['name', 'price', 'createdAt'],
    default: 'createdAt',
    example: 'createdAt',
  })
  @IsOptional()
  @IsIn(['name', 'price', 'createdAt'])
  sortBy: 'name' | 'price' | 'createdAt' = 'createdAt';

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

  @ApiPropertyOptional({
    type: 'integer',
    description: 'Filter by category ID',
    example: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  categoryId?: number;
}
