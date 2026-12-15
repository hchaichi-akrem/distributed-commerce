import { ApiProperty } from '@nestjs/swagger';
import { IsByteLength, IsString, MinLength } from 'class-validator';
import { NewPasswordDto } from './new-password.dto.js';

export class ChangePasswordDto extends NewPasswordDto {
  @ApiProperty({
    minLength: 8,
    maxLength: 72,
    type: String,
    example: 'Password123!',
    description: 'Current password, at most 72 UTF-8 bytes',
    writeOnly: true,
  })
  @IsString()
  @MinLength(8)
  @IsByteLength(0, 72)
  currentPassword: string;
}
