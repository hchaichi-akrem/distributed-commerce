import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OrderStatus } from '../../generated/prisma/enums.js';
import { QueryMyOrdersDto } from './query-my-orders.dto.js';

describe('QueryMyOrdersDto', () => {
  it('defaults pagination and sorting', async () => {
    const dto = plainToInstance(QueryMyOrdersDto, {});
    expect(dto).toMatchObject({
      page: 1,
      limit: 10,
      sortBy: 'createdAt',
      order: 'desc',
    });
    expect(await validate(dto)).toEqual([]);
  });

  it.each(Object.values(OrderStatus))(
    'accepts status %s and valid query values',
    async (status) => {
      const dto = plainToInstance(QueryMyOrdersDto, {
        page: '2',
        limit: '100',
        status,
        sortBy: 'totalAmount',
        order: 'asc',
      });
      expect(await validate(dto)).toEqual([]);
      expect(dto).toMatchObject({
        page: 2,
        limit: 100,
        status,
        sortBy: 'totalAmount',
        order: 'asc',
      });
    },
  );

  it.each([
    ['page', '0'],
    ['page', '-1'],
    ['page', '1.5'],
    ['page', 'no'],
    ['page', '90071992547410'],
    ['limit', '0'],
    ['limit', '1.5'],
    ['limit', '101'],
    ['status', 'UNKNOWN'],
    ['sortBy', 'userId'],
    ['order', 'ascending'],
  ])('rejects invalid %s value %s', async (key, value) => {
    const dto = plainToInstance(QueryMyOrdersDto, { [key]: value });
    expect((await validate(dto)).some((error) => error.property === key)).toBe(
      true,
    );
  });

  it('rejects a userId query parameter', async () => {
    const dto = plainToInstance(QueryMyOrdersDto, { userId: '2' });
    expect(
      await validate(dto, { whitelist: true, forbidNonWhitelisted: true }),
    ).not.toEqual([]);
  });
});
