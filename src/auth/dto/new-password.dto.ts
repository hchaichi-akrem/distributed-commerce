import { ApiProperty } from '@nestjs/swagger';
import { IsByteLength, IsString, MinLength } from 'class-validator';

export class NewPasswordDto {
  @ApiProperty({
    minLength: 8,
    maxLength: 72,
    description: 'At least 8 characters and at most 72 UTF-8 bytes',
    writeOnly: true,
  })
  @IsString()
  @MinLength(8)
  @IsByteLength(0, 72)
  newPassword: string;

  @ApiProperty({ description: 'Must match newPassword', writeOnly: true })
  @IsString()
  @MinLength(8)
  @IsByteLength(0, 72)
  confirmPassword: string;
}
