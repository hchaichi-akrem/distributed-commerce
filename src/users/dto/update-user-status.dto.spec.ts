import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { UpdateUserStatusDto } from './update-user-status.dto.js';

describe('UpdateUserStatusDto', () => {
  it.each([true, false])('accepts the boolean value %s', async (isActive) => {
    const dto = plainToInstance(UpdateUserStatusDto, { isActive });

    expect(await validate(dto)).toHaveLength(0);
  });

  it.each(['true', 'false'])('rejects the string value "%s"', async (value) => {
    const dto = plainToInstance(UpdateUserStatusDto, { isActive: value });

    expect(await validate(dto)).not.toHaveLength(0);
  });

  it('rejects a missing isActive value', async () => {
    const dto = plainToInstance(UpdateUserStatusDto, {});

    expect(await validate(dto)).not.toHaveLength(0);
  });

  it('rejects additional properties', async () => {
    const dto = plainToInstance(UpdateUserStatusDto, {
      isActive: true,
      role: 'ADMIN',
    });

    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    expect(errors.some((error) => error.property === 'role')).toBe(true);
  });
});
