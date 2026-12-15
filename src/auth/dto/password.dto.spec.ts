import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ChangePasswordDto } from './change-password.dto.js';
import { ForgotPasswordDto } from './forgot-password.dto.js';
import { ResetPasswordDto } from './reset-password.dto.js';

describe('Password DTO validation', () => {
  it.each([
    ['too short', '1234567', false],
    ['minimum length', '12345678', true],
    ['bcrypt boundary', 'a'.repeat(72), true],
    ['over bcrypt boundary', 'a'.repeat(73), false],
    ['UTF-8 boundary', '\u00e9'.repeat(36), true],
    ['UTF-8 over bcrypt boundary', '\u00e9'.repeat(37), false],
    ['non-string', 12345678, false],
    ['null', null, false],
  ])('validates %s for change and reset', async (_name, password, valid) => {
    const fields = {
      currentPassword: 'Current-password-123',
      newPassword: password,
      confirmPassword: password,
    };
    const change = plainToInstance(ChangePasswordDto, fields);
    const reset = plainToInstance(ResetPasswordDto, {
      newPassword: password,
      confirmPassword: password,
      token: 'ab'.repeat(32),
    });
    expect((await validate(change)).length === 0).toBe(valid);
    expect((await validate(reset)).length === 0).toBe(valid);
  });

  it('rejects malformed tokens and invalid emails', async () => {
    const reset = plainToInstance(ResetPasswordDto, {
      newPassword: 'New-password-123',
      confirmPassword: 'New-password-123',
      token: 'not-a-reset-token',
    });
    expect((await validate(reset)).map((error) => error.property)).toContain(
      'token',
    );
    expect(
      await validate(
        plainToInstance(ForgotPasswordDto, { email: 'not-an-email' }),
      ),
    ).not.toHaveLength(0);
  });
});
