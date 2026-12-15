import { Prisma } from '../generated/prisma/client.js';

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export interface PaymentProvider {
  process(payment: {
    id: number;
    orderId: number;
    amount: Prisma.Decimal;
  }): Promise<'SUCCEEDED' | 'FAILED'>;
}
