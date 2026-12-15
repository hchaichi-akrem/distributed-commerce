import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { UpdateUserDto } from './update-user.dto.js';

describe('UpdateUserDto', () => {
  it.each([
    { firstName: 'Jane' },
    { lastName: 'Smith' },
    { firstName: 'Jane', lastName: 'Smith' },
  ])('accepts valid name updates', async (body) => {
    const dto = plainToInstance(UpdateUserDto, body);

    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects an empty request body', async () => {
    const dto = plainToInstance(UpdateUserDto, {});

    expect(await validate(dto)).not.toHaveLength(0);
  });

  it.each(['firstName', 'lastName'])('rejects an empty %s', async (field) => {
    const dto = plainToInstance(UpdateUserDto, {
      [field]: '',
    });

    expect(await validate(dto)).toHaveLength(1);
  });

  it.each(['firstName', 'lastName'])(
    'rejects a %s longer than 50 characters',
    async (field) => {
      const dto = plainToInstance(UpdateUserDto, {
        [field]: 'A'.repeat(51),
      });

      expect(await validate(dto)).toHaveLength(1);
    },
  );

  it('rejects unknown properties', async () => {
    const dto = plainToInstance(UpdateUserDto, {
      firstName: 'Jane',
      role: 'ADMIN',
    });

    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    expect(errors.some((error) => error.property === 'role')).toBe(true);
  });
});
