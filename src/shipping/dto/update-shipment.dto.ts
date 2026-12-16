import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsDefined,
  IsString,
  Length,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ShippingAddressDto } from './shipping-address.dto.js';

export class UpdateShipmentDto {
  @ApiPropertyOptional({ example: 'FedEx' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Length(1, 100)
  carrier?: string;

  @ApiPropertyOptional({ format: 'date-time', example: '2026-12-21T10:00:00.000Z' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsDateString()
  estimatedDeliveryAt?: string;

  @ApiPropertyOptional({ type: ShippingAddressDto })
  @ValidateIf((_object, value) => value !== undefined)
  @IsDefined()
  @ValidateNested()
  @Type(() => ShippingAddressDto)
  shippingAddress?: ShippingAddressDto;
}
