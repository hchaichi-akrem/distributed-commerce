import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import { AppModule } from '../app.module.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { PAYMENT_PROVIDER } from '../payments/payment-provider.js';
import { PaymentsService } from '../payments/payments.service.js';
import { ProductsService } from '../products/products.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NOTIFICATION_EVENTS } from './events/notification.events.js';
import { NotificationsService } from './notifications.service.js';
import {
  assertIsolatedTestDatabaseConnection,
  getIsolatedTestDatabaseTarget,
} from '../common/testing/database-test-safety.js';

const databaseUrl = process.env.NOTIFICATIONS_TEST_DATABASE_URL;
const databaseTarget = getIsolatedTestDatabaseTarget(
  databaseUrl,
  'NOTIFICATIONS_TEST_DATABASE_URL',
);

describe.skipIf(!databaseUrl)('Notifications PostgreSQL integration', () => {
  const schema = `notifications_test_${randomUUID().replaceAll('-', '')}`;
  let connection: Client;
  let prisma: PrismaClient;
  let module: TestingModule;
  let orders: OrdersService;
  let payments: PaymentsService;
  let inventory: InventoryService;
  let products: ProductsService;
  let notifications: NotificationsService;
  let emitter: EventEmitter2;
  const provider = { process: vi.fn() };

  beforeAll(async () => {
    vi.stubEnv('JWT_SECRET', 'notifications-database-test-secret');
    if (!databaseTarget)
      throw new Error('Notifications test database URL is required');
    connection = new Client({
      connectionString: databaseTarget.connectionString,
    });
    await connection.connect();
    await assertIsolatedTestDatabaseConnection(connection, databaseTarget);
    await connection.query(`CREATE SCHEMA "${schema}"`);
    await connection.query(`SET search_path TO "${schema}"`);
    const migrations = join(process.cwd(), 'prisma', 'migrations');
    for (const dir of (await readdir(migrations, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))) {
      await connection.query(
        await readFile(join(migrations, dir.name, 'migration.sql'), 'utf8'),
      );
    }
    prisma = new PrismaClient({
      adapter: new PrismaPg(
        { connectionString: databaseUrl, options: `-c search_path=${schema}` },
        { schema },
      ),
    });
    const [context] = await prisma.$queryRaw<Array<{ schema: string }>>`
      SELECT current_schema() AS schema
    `;
    if (context?.schema !== schema) {
      throw new Error(
        'Refusing to run database tests outside the isolated schema',
      );
    }
    module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(PAYMENT_PROVIDER)
      .useValue(provider)
      .compile();
    await module.init();
    orders = module.get(OrdersService);
    payments = module.get(PaymentsService);
    inventory = module.get(InventoryService);
    products = module.get(ProductsService);
    notifications = module.get(NotificationsService);
    emitter = module.get(EventEmitter2);
  });

  beforeEach(async () => {
    if (!databaseTarget)
      throw new Error('Notifications test database URL is required');
    await assertIsolatedTestDatabaseConnection(
      connection,
      databaseTarget,
      schema,
    );
  });

  afterAll(async () => {
    await module?.close();
    await prisma?.$disconnect();
    await connection?.end();
    vi.unstubAllEnvs();
  });

  async function fixtures() {
    const suffix = randomUUID();
    const customer = await prisma.user.create({
      data: {
        email: `customer-${suffix}@example.test`,
        password: 'test',
        firstName: 'Test',
        lastName: 'Customer',
      },
    });
    const admin = await prisma.user.create({
      data: {
        email: `admin-${suffix}@example.test`,
        password: 'test',
        firstName: 'Test',
        lastName: 'Admin',
        role: 'ADMIN',
      },
    });
    const category = await prisma.category.create({ data: { name: suffix } });
    const product = await prisma.product.create({
      data: {
        name: 'Test product',
        price: 10,
        stock: 10,
        categoryId: category.id,
        inventory: { create: { quantity: 10, lowStockThreshold: 5 } },
      },
    });
    return { customer, admin, product };
  }

  it('creates order and inventory notifications only after committed transitions', async () => {
    const { customer, admin, product } = await fixtures();
    const result = await orders.create(customer.id, {
      items: [{ productId: product.id, quantity: 6 }],
    });
    const orderId = result.data.id;
    await orders.updateStatus(orderId, 'CONFIRMED', admin.id);
    await orders.updateStatus(orderId, 'PROCESSING', admin.id);
    await orders.updateStatus(orderId, 'SHIPPED', admin.id);
    await orders.updateStatus(orderId, 'DELIVERED', admin.id);
    const ownerRows = await prisma.notification.findMany({
      where: { userId: customer.id },
      orderBy: { id: 'asc' },
    });
    expect(ownerRows.map((row) => row.type)).toEqual([
      'ORDER_CREATED',
      'ORDER_CONFIRMED',
      'ORDER_SHIPPED',
      'ORDER_DELIVERED',
    ]);
    expect(ownerRows[0]).toMatchObject({
      userId: customer.id,
      title: 'Order Pending',
      message: `Order #${orderId} is pending.`,
      isRead: false,
      readAt: null,
      data: {
        orderId,
        status: 'PENDING',
        eventKey: `order:${orderId}:PENDING`,
      },
    });
    const adminRows = await prisma.notification.findMany({
      where: { userId: admin.id, type: 'LOW_STOCK' },
    });
    expect(adminRows).toHaveLength(1);
    expect(adminRows[0].data).toMatchObject({
      productId: product.id,
      availableQuantity: 4,
    });
    await expect(
      orders.updateStatus(orderId, 'CANCELLED', admin.id),
    ).rejects.toThrow();
    await expect(
      orders.create(customer.id, {
        items: [{ productId: product.id, quantity: 100 }],
      }),
    ).rejects.toThrow();
    expect(
      await prisma.notification.count({ where: { userId: customer.id } }),
    ).toBe(4);
  });

  it('notifies the owner on cancellation by an admin', async () => {
    const { customer, admin, product } = await fixtures();
    const order = await orders.create(customer.id, {
      items: [{ productId: product.id, quantity: 1 }],
    });
    await orders.cancelOrder(order.data.id, admin.id, 'ADMIN');
    expect(
      await prisma.notification.findMany({
        where: { userId: customer.id, type: 'ORDER_CANCELLED' },
      }),
    ).toHaveLength(1);
    expect(
      await prisma.notification.count({
        where: { userId: admin.id, type: 'ORDER_CANCELLED' },
      }),
    ).toBe(0);
  });

  it.each(['SUCCEEDED', 'FAILED'] as const)(
    'notifies the order owner when payment is %s',
    async (outcome) => {
      const { customer, admin, product } = await fixtures();
      const order = await orders.create(customer.id, {
        items: [{ productId: product.id, quantity: 1 }],
      });
      provider.process.mockResolvedValue(outcome);
      const payment = await payments.create(customer.id, {
        orderId: order.data.id,
        method: 'CARD',
      });
      expect(
        await prisma.notification.findFirst({
          where: { userId: customer.id, type: `PAYMENT_${outcome}` },
        }),
      ).toMatchObject({
        title: outcome === 'SUCCEEDED' ? 'Payment succeeded' : 'Payment failed',
        data: {
          orderId: order.data.id,
          paymentId: payment.data.id,
          status: outcome,
          eventKey: `payment:${payment.data.id}:${outcome}`,
        },
      });
      expect(
        await prisma.notification.count({
          where: { userId: admin.id, type: `PAYMENT_${outcome}` },
        }),
      ).toBe(0);
    },
  );

  it('does not notify for a rolled-back payment', async () => {
    const { customer, product } = await fixtures();
    const order = await orders.create(customer.id, {
      items: [{ productId: product.id, quantity: 1 }],
    });
    provider.process.mockRejectedValue(new Error('provider failed'));
    await expect(
      payments.create(customer.id, { orderId: order.data.id, method: 'CARD' }),
    ).rejects.toThrow('provider failed');
    expect(
      await prisma.payment.count({ where: { orderId: order.data.id } }),
    ).toBe(0);
    expect(
      await prisma.notification.count({
        where: {
          userId: customer.id,
          type: { in: ['PAYMENT_FAILED', 'PAYMENT_SUCCEEDED'] },
        },
      }),
    ).toBe(0);
  });

  it('alerts again after recovery, but not on reads or repeated low stock', async () => {
    const { admin, product } = await fixtures();
    await inventory.adjustStock(product.id, 4, 'test', admin.id);
    await inventory.findOne(product.id);
    await inventory.findOne(product.id);
    await inventory.adjustStock(product.id, 3, 'test', admin.id);
    expect(
      await prisma.notification.count({
        where: { userId: admin.id, type: 'LOW_STOCK' },
      }),
    ).toBe(1);
    await inventory.restock(product.id, 7, admin.id);
    await products.update(product.id, { stock: 4 });
    const alerts = await prisma.notification.findMany({
      where: { userId: admin.id, type: 'LOW_STOCK' },
    });
    expect(alerts).toHaveLength(2);
    expect(new Set(alerts.map((row) => JSON.stringify(row.data))).size).toBe(2);
  });

  it('deduplicates concurrent and replayed events even after deletion', async () => {
    const { customer } = await fixtures();
    const event = {
      orderId: 12345,
      userId: customer.id,
      status: 'CONFIRMED' as const,
    };
    await Promise.all(
      Array.from({ length: 10 }, () =>
        emitter.emitAsync(NOTIFICATION_EVENTS.ORDER_STATUS_CHANGED, event),
      ),
    );
    const first = await prisma.notification.findMany({
      where: { userId: customer.id, type: 'ORDER_CONFIRMED' },
    });
    expect(first).toHaveLength(1);
    await notifications.deleteNotification(first[0].id, customer.id);
    await emitter.emitAsync(NOTIFICATION_EVENTS.ORDER_STATUS_CHANGED, event);
    expect(
      await prisma.notification.count({
        where: { userId: customer.id, type: 'ORDER_CONFIRMED' },
      }),
    ).toBe(0);
  });

  it('preserves the first readAt under concurrent mark-read requests', async () => {
    const { customer } = await fixtures();
    const created = await notifications.createNotification(customer.id, {
      type: 'ORDER_CREATED',
      title: 'Test',
      message: 'Test',
    });
    if (!created.data) throw new Error('Notification was not created');
    const [first, second] = await Promise.all([
      notifications.markAsRead(created.data.id, customer.id),
      notifications.markAsRead(created.data.id, customer.id),
    ]);
    expect(first.data.readAt).toEqual(second.data.readAt);
    expect(first.data.isRead).toBe(true);
  });
});
