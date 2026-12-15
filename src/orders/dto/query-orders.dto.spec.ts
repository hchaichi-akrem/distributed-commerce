import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { QueryOrdersDto } from './query-orders.dto.js';

describe('QueryOrdersDto', () => {
  it('applies defaults and transforms valid filters', async () => {
    const defaults = plainToInstance(QueryOrdersDto, {});
    expect(defaults).toMatchObject({
      page: 1,
      limit: 10,
      sortBy: 'createdAt',
      order: 'desc',
    });
    const query = plainToInstance(QueryOrdersDto, {
      page: '2',
      limit: '100',
      status: 'SHIPPED',
      userId: '4',
      sortBy: 'totalAmount',
      order: 'asc',
    });
    expect(await validate(query)).toEqual([]);
    expect(query).toMatchObject({
      page: 2,
      limit: 100,
      status: 'SHIPPED',
      userId: 4,
      sortBy: 'totalAmount',
      order: 'asc',
    });
  });

  it.each([
    ['page', '0'],
    ['page', '1.5'],
    ['limit', '0'],
    ['limit', '101'],
    ['userId', '0'],
    ['userId', '1.5'],
    ['userId', '2147483648'],
    ['userId', 'invalid'],
    ['status', 'UNKNOWN'],
    ['sortBy', 'userId'],
    ['order', 'ascending'],
  ])('rejects invalid %s value %s', async (field, value) => {
    const query = plainToInstance(QueryOrdersDto, { [field]: value });
    expect(
      (await validate(query)).some((error) => error.property === field),
    ).toBe(true);
  });
});
