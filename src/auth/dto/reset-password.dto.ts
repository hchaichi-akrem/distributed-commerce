import { ApiProperty } from '@nestjs/swagger';
import { IsHexadecimal, IsString, Length } from 'class-validator';
import { NewPasswordDto } from './new-password.dto.js';

export class ResetPasswordDto extends NewPasswordDto {
  @ApiProperty({
    description: 'One-use token delivered by the password reset email adapter',
    minLength: 64,
    maxLength: 64,
    writeOnly: true,
  })
  @IsString()
  @IsHexadecimal()
  @Length(64, 64)
  token: string;
}
