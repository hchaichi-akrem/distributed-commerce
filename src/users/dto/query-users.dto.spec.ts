import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { QueryUsersDto } from './query-users.dto.js';

describe('QueryUsersDto', () => {
  it('applies default pagination and sorting values', () => {
    const dto = plainToInstance(QueryUsersDto, {});

    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(10);
    expect(dto.sortBy).toBe('createdAt');
    expect(dto.order).toBe('desc');
  });

  it('transforms valid query parameters to their expected types', async () => {
    const dto = plainToInstance(QueryUsersDto, {
      page: '2',
      limit: '25',
      search: 'john',
      role: 'CUSTOMER',
      isActive: 'false',
      sortBy: 'email',
      order: 'asc',
    });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.page).toBe(2);
    expect(dto.limit).toBe(25);
    expect(dto.isActive).toBe(false);
  });

  it('rejects invalid page and limit values', async () => {
    const dto = plainToInstance(QueryUsersDto, {
      page: '0',
      limit: '0',
    });

    const errors = await validate(dto);

    expect(errors.some((error) => error.property === 'page')).toBe(true);
    expect(errors.some((error) => error.property === 'limit')).toBe(true);
  });

  it('rejects a limit above 100', async () => {
    const dto = plainToInstance(QueryUsersDto, { limit: '101' });

    const errors = await validate(dto);

    expect(errors.some((error) => error.property === 'limit')).toBe(true);
  });

  it.each([
    ['role', 'SUPERADMIN'],
    ['isActive', 'yes'],
    ['sortBy', 'lastName'],
    ['order', 'ascending'],
  ])('rejects invalid %s values', async (property, value) => {
    const dto = plainToInstance(QueryUsersDto, { [property]: value });

    const errors = await validate(dto);

    expect(errors.some((error) => error.property === property)).toBe(true);
  });
});
