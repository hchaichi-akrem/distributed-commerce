import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateOrderDto } from './create-order.dto.js';

describe('CreateOrderDto', () => {
  const check = (body: object) =>
    validate(plainToInstance(CreateOrderDto, body), {
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
    });

  it('accepts multiple distinct items', async () => {
    expect(
      await check({
        items: [
          { productId: 1, quantity: 2 },
          { productId: 3, quantity: 1 },
        ],
      }),
    ).toEqual([]);
  });

  it.each([
    {},
    { items: [] },
    { items: 'invalid' },
    { items: [null] },
    { items: [{ productId: 0, quantity: 1 }] },
    { items: [{ productId: 1.5, quantity: 1 }] },
    { items: [{ productId: 2147483648, quantity: 1 }] },
    { items: [{ productId: 1, quantity: 0 }] },
    { items: [{ productId: 1, quantity: '2' }] },
    { items: [{ productId: 1, quantity: 2147483648 }] },
    {
      items: [
        { productId: 1, quantity: 1 },
        { productId: 1, quantity: 2 },
      ],
    },
    { items: [{ productId: 1, quantity: 1, unitPrice: 1 }] },
    { items: [{ productId: 1, quantity: 1 }], userId: 2 },
    { items: [{ productId: 1, quantity: 1 }], totalAmount: 1 },
  ])('rejects invalid input %#', async (body) => {
    expect(await check(body)).not.toEqual([]);
  });
});
