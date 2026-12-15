import { IsEmail, IsString, MinLength, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class LoginDto {
  @ApiProperty({
    type: String,
    format: 'email',
    description: 'Registered account email',
    example: 'customer@example.com',
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    type: String,
    description: 'Account password',
    example: 'Password123!',
    writeOnly: true,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(72)
  password: string;
}
