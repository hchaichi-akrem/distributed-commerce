import { IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RefreshTokenDto {
  @ApiProperty({
    type: String,
    description:
      'Opaque refresh token returned by login or refresh; not the access JWT',
    example: 'a'.repeat(128),
    writeOnly: true,
  })
  @IsString()
  @MinLength(64)
  refreshToken: string;
}
