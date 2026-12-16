import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { ShippingAddressDto } from './shipping-address.dto.js';

export class CreateShipmentDto {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 2147483647, example: 8 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  orderId: number;

  @ApiProperty({ example: 'DHL' })
  @IsString()
  @Length(1, 100)
  carrier: string;

  @ApiProperty({ type: ShippingAddressDto })
  @ValidateNested()
  @Type(() => ShippingAddressDto)
  shippingAddress: ShippingAddressDto;

  @ApiPropertyOptional({ format: 'date-time', example: '2026-12-20T10:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  estimatedDeliveryAt?: string;
}
