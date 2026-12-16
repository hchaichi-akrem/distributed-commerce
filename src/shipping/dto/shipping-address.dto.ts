import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class ShippingAddressDto {
  @ApiProperty({ example: 'Customer Name' })
  @IsString()
  @Length(1, 200)
  fullName: string;

  @ApiProperty({ example: '+21600000000' })
  @IsString()
  @Length(1, 50)
  phone: string;

  @ApiProperty({ example: 'Street Example' })
  @IsString()
  @Length(1, 300)
  address: string;

  @ApiProperty({ example: 'Tunis' })
  @IsString()
  @Length(1, 100)
  city: string;

  @ApiProperty({ example: '1000' })
  @IsString()
  @Length(1, 30)
  postalCode: string;

  @ApiProperty({ example: 'Tunisia' })
  @IsString()
  @Length(1, 100)
  country: string;
}
