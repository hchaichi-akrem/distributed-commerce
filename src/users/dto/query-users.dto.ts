import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class QueryUsersDto {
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
    description: 'Users per page (1-100)',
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
    description:
      'Case-insensitive search across email, first name, and last name',
    example: 'john',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Filter by user role',
    enum: ['ADMIN', 'CUSTOMER'],
    example: 'CUSTOMER',
  })
  @IsOptional()
  @IsIn(['ADMIN', 'CUSTOMER'])
  role?: 'ADMIN' | 'CUSTOMER';

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Filter active or inactive users',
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
    type: String,
    description: 'Field used to sort users',
    enum: ['createdAt', 'email', 'firstName'],
    default: 'createdAt',
    example: 'createdAt',
  })
  @IsOptional()
  @IsIn(['createdAt', 'email', 'firstName'])
  sortBy: 'createdAt' | 'email' | 'firstName' = 'createdAt';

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
