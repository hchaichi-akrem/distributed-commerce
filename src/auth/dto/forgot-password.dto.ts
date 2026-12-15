import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, MaxLength } from 'class-validator';

export class ForgotPasswordDto {
  @ApiProperty({
    type: String,
    format: 'email',
    description: 'Account email for password recovery',
    example: 'customer@example.com',
  })
  @IsEmail()
  @MaxLength(254)
  email: string;
}
