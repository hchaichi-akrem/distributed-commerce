import { ApiPropertyOptional } from '@nestjs/swagger';

export class MarkNotificationReadDto {
  @ApiPropertyOptional({
    deprecated: true,
    description: 'Notification ownership is derived from the JWT; no request body fields are used.',
  })
  _unused?: never;
}
