import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';

import { UserRole } from '../../generated/prisma/enums.js';

export class ChangeUserRoleDto {
  @ApiProperty({
    enum: UserRole,
    example: UserRole.ADMIN,
    description: 'Role to assign to the user',
  })
  @IsEnum(UserRole)
  role!: UserRole;
}
