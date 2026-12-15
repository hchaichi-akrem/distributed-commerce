import { Prisma } from '../generated/prisma/client.js';

export async function lockOrder(
  tx: Prisma.TransactionClient,
  orderId: number,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(1380270674::integer, ${orderId}::integer)`;
}
