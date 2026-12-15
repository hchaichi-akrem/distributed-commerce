import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class UpdateUserStatusDto {
  @ApiProperty({
    type: Boolean,
    example: true,
    description: 'Whether the user account is active',
  })
  @IsBoolean()
  isActive!: boolean;
}
