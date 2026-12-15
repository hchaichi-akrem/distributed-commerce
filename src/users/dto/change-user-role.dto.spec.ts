import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ChangeUserRoleDto } from './change-user-role.dto.js';
import { UserRole } from '../../generated/prisma/enums.js';

describe('ChangeUserRoleDto', () => {
  it.each([UserRole.ADMIN, UserRole.CUSTOMER])(
    'accepts the %s role',
    async (role) => {
      const dto = plainToInstance(ChangeUserRoleDto, { role });

      expect(await validate(dto)).toHaveLength(0);
    },
  );

  it('rejects an invalid role', async () => {
    const dto = plainToInstance(ChangeUserRoleDto, { role: 'SUPERADMIN' });

    expect(await validate(dto)).not.toHaveLength(0);
  });

  it('rejects a missing role', async () => {
    const dto = plainToInstance(ChangeUserRoleDto, {});

    expect(await validate(dto)).not.toHaveLength(0);
  });

  it('rejects additional properties', async () => {
    const dto = plainToInstance(ChangeUserRoleDto, {
      role: UserRole.ADMIN,
      isActive: false,
    });

    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    expect(errors.some((error) => error.property === 'isActive')).toBe(true);
  });
});
