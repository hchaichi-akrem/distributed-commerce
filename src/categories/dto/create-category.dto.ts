import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateCategoryDto {
  @ApiProperty({
    type: String,
    description: 'Unique category name',
    example: 'Footwear',
  })
  @IsString()
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Category details',
    example: 'Shoes and accessories',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}
