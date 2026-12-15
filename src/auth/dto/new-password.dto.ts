import { ApiProperty } from '@nestjs/swagger';
import { IsByteLength, IsString, MinLength } from 'class-validator';

export class NewPasswordDto {
  @ApiProperty({
    minLength: 8,
    maxLength: 72,
    type: String,
    example: 'NewPassword123!',
    description: 'At least 8 characters and at most 72 UTF-8 bytes',
    writeOnly: true,
  })
  @IsString()
  @MinLength(8)
  @IsByteLength(0, 72)
  newPassword: string;

  @ApiProperty({
    type: String,
    maxLength: 72,
    description: 'Must match newPassword; at most 72 UTF-8 bytes',
    example: 'NewPassword123!',
    writeOnly: true,
  })
  @IsString()
  @MinLength(8)
  @IsByteLength(0, 72)
  confirmPassword: string;
}
