import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

export class RestockDto {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 2147483647, example: 10 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  quantity: number;
}
