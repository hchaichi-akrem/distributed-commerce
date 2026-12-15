import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PAYMENT_PROVIDER } from '../payments/payment-provider.js';
import { PaymentsService } from '../payments/payments.service.js';
import { ProductsService } from '../products/products.service.js';
import { OrdersService } from './orders.service.js';
import { QueryMyOrdersDto } from './dto/query-my-orders.dto.js';
import { QueryOrdersDto } from './dto/query-orders.dto.js';

const databaseUrl = process.env.ORDERS_TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)('OrdersService PostgreSQL transactions', () => {
  const schema = `orders_test_${randomUUID().replaceAll('-', '')}`;
  let connection: Client;
  let prisma: PrismaClient;
  let module: TestingModule;
  let service: OrdersService;
  let payments: PaymentsService;
  const paymentProvider = { process: vi.fn() };
  let schemaCreated = false;

  beforeAll(async () => {
    connection = new Client({ connectionString: databaseUrl });
    await connection.connect();
    await connection.query(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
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
      throw new Error('Refusing to run database tests outside the isolated schema');
    }
    module = await Test.createTestingModule({
      providers: [
        OrdersService,
        PaymentsService,
        { provide: PAYMENT_PROVIDER, useValue: paymentProvider },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(OrdersService);
    payments = module.get(PaymentsService);
  });

  beforeEach(() => {
    paymentProvider.process.mockReset().mockResolvedValue('SUCCEEDED');
  });

  afterAll(async () => {
    await module?.close();
    await prisma?.$disconnect();
    if (schemaCreated)
      await connection.query(`DROP SCHEMA "${schema}" CASCADE`);
    await connection?.end();
  });

  async function fixtures() {
    const suffix = randomUUID();
    const user = await prisma.user.create({
      data: {
        email: `${suffix}@example.test`,
        password: 'test',
        firstName: 'Test',
        lastName: 'User',
      },
    });
    const category = await prisma.category.create({ data: { name: suffix } });
    const first = await prisma.product.create({
      data: { name: 'First', price: '0.10', stock: 1, categoryId: category.id },
    });
    const second = await prisma.product.create({
      data: {
        name: 'Second',
        price: '0.20',
        stock: 0,
        categoryId: category.id,
      },
    });
    return { user, first, second };
  }

  it('orders history by actual transition time when an earlier transaction reads later', async () => {
    const { user, first } = await fixtures();
    const order = await service.create(user.id, {
      items: [{ productId: first.id, quantity: 1 }],
    });
    let readStarted: () => void = () => undefined;
    let resumeRead: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      resumeRead = resolve;
    });
    const delayedPrisma = prisma.$extends({
      query: {
        order: {
          async findUnique({ args, query }) {
            if (args.where.id === order.data.id) {
              readStarted();
              await resume;
            }
            return query(args);
          },
        },
      },
    });
    const delayedModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: PrismaService, useValue: delayedPrisma },
      ],
    }).compile();
    try {
      const later = delayedModule
        .get(OrdersService)
        .updateStatus(order.data.id, 'PROCESSING', user.id);
      await Promise.race([
        started,
        later.then(() => {
          throw new Error('Transition unexpectedly completed');
        }),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 25));
      await service.updateStatus(order.data.id, 'CONFIRMED', user.id);
      resumeRead();
      await later;
      const history = await service.findHistory(
        order.data.id,
        user.id,
        'CUSTOMER',
      );
      expect(history.data.map((entry) => entry.status)).toEqual([
        'PENDING',
        'CONFIRMED',
        'PROCESSING',
      ]);
    } finally {
      resumeRead();
      await delayedModule.close();
    }
  });

  it.each(['reservation', 'restoration'] as const)(
    'does not overwrite a stock %s during an admin product edit',
    async (operation) => {
      const { user, first } = await fixtures();
      const order =
        operation === 'restoration'
          ? await service.create(user.id, {
              items: [{ productId: first.id, quantity: 1 }],
            })
          : undefined;
      let readComplete: () => void = () => undefined;
      let resumeEdit: () => void = () => undefined;
      const read = new Promise<void>((resolve) => {
        readComplete = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        resumeEdit = resolve;
      });
      const delayedPrisma = prisma.$extends({
        query: {
          product: {
            async findFirst({ args, query }) {
              const result = await query(args);
              if (args.where?.id === first.id) {
                readComplete();
                await resume;
              }
              return result;
            },
          },
        },
      });
      const productModule = await Test.createTestingModule({
        providers: [
          ProductsService,
          { provide: PrismaService, useValue: delayedPrisma },
        ],
      }).compile();
      try {
        const edit = productModule
          .get(ProductsService)
          .update(first.id, { stock: operation === 'reservation' ? 1 : 0 });
        await Promise.race([
          read,
          edit.then(() => {
            throw new Error('Edit unexpectedly completed');
          }),
        ]);
        if (order) {
          await service.cancelOrder(order.data.id, user.id, 'CUSTOMER');
        } else {
          await service.create(user.id, {
            items: [{ productId: first.id, quantity: 1 }],
          });
        }
        resumeEdit();
        await expect(edit).rejects.toBeInstanceOf(ConflictException);
        expect(
          (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
            .stock,
        ).toBe(operation === 'reservation' ? 0 : 1);
      } finally {
        resumeEdit();
        await productModule.close();
      }
    },
  );

  it.each(['admin', 'customer'] as const)(
    'returns a consistent %s order page when an order is created concurrently',
    async (viewer) => {
      const { user, first } = await fixtures();
      let rowsRead: () => void = () => undefined;
      let resumeCount: () => void = () => undefined;
      const rows = new Promise<void>((resolve) => {
        rowsRead = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        resumeCount = resolve;
      });
      const delayedPrisma = prisma.$extends({
        query: {
          order: {
            async findMany({ args, query }) {
              const result = await query(args);
              rowsRead();
              return result;
            },
            async count({ args, query }) {
              await resume;
              return query(args);
            },
          },
        },
      });
      const listModule = await Test.createTestingModule({
        providers: [
          OrdersService,
          { provide: PrismaService, useValue: delayedPrisma },
        ],
      }).compile();
      try {
        const lists = listModule.get(OrdersService);
        const list =
          viewer === 'admin'
            ? lists.findAll(
                Object.assign(new QueryOrdersDto(), { userId: user.id }),
              )
            : lists.findMyOrders(user.id, new QueryMyOrdersDto());
        await Promise.race([
          rows,
          list.then(() => {
            throw new Error('List unexpectedly completed');
          }),
        ]);
        await service.create(user.id, {
          items: [{ productId: first.id, quantity: 1 }],
        });
        resumeCount();
        const result = await list;
        expect(result.data).toHaveLength(0);
        expect(result.meta.total).toBe(0);
      } finally {
        resumeCount();
        await listModule.close();
      }
    },
  );

  it('creates a single COD payment using the order total even under concurrent requests', async () => {
    const { user, first } = await fixtures();
    const order = await service.create(user.id, {
      items: [{ productId: first.id, quantity: 1 }],
    });
    const requests = await Promise.allSettled([
      payments.create(user.id, {
        orderId: order.data.id,
        method: 'CASH_ON_DELIVERY',
      }),
      payments.create(user.id, {
        orderId: order.data.id,
        method: 'CASH_ON_DELIVERY',
      }),
    ]);
    const success = requests.find((result) => result.status === 'fulfilled');
    const failure = requests.find((result) => result.status === 'rejected');
    expect(
      requests.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(failure?.status === 'rejected' && failure.reason).toBeInstanceOf(
      ConflictException,
    );
    expect(
      success?.status === 'fulfilled' && success.value.data.amount.toString(),
    ).toBe('0.1');
    expect(success?.status === 'fulfilled' && success.value.data.status).toBe(
      'PENDING',
    );
    expect(
      await prisma.payment.count({ where: { orderId: order.data.id } }),
    ).toBe(1);
    expect(paymentProvider.process).not.toHaveBeenCalled();
  });

  it.each(['SUCCEEDED', 'FAILED'] as const)(
    'persists mock %s without changing order status',
    async (outcome) => {
      const { user, first } = await fixtures();
      const order = await service.create(user.id, {
        items: [{ productId: first.id, quantity: 1 }],
      });
      paymentProvider.process.mockResolvedValue(outcome);
      const result = await payments.create(user.id, {
        orderId: order.data.id,
        method: 'CARD',
      });
      expect(result.data.status).toBe(outcome);
      expect(
        (await prisma.order.findUniqueOrThrow({ where: { id: order.data.id } }))
          .status,
      ).toBe('PENDING');
      await expect(
        payments.create(user.id, { orderId: order.data.id, method: 'CARD' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(paymentProvider.process).toHaveBeenCalledTimes(1);
      expect(
        await payments.findOne(result.data.id, user.id, 'CUSTOMER'),
      ).toEqual(result);
      expect(
        await payments.findOne(result.data.id, user.id + 100, 'ADMIN'),
      ).toEqual(result);
      await expect(
        payments.findOne(result.data.id, user.id + 100, 'CUSTOMER'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );

  it('rolls back initiation on provider errors', async () => {
    const { user, first } = await fixtures();
    const order = await service.create(user.id, {
      items: [{ productId: first.id, quantity: 1 }],
    });
    paymentProvider.process.mockRejectedValue(
      new Error('provider unavailable'),
    );
    await expect(
      payments.create(user.id, { orderId: order.data.id, method: 'CARD' }),
    ).rejects.toThrow('provider unavailable');
    expect(
      await prisma.payment.count({ where: { orderId: order.data.id } }),
    ).toBe(0);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.data.id } }))
        .status,
    ).toBe('PENDING');
  });

  it('serializes a successful card payment with cancellation', async () => {
    const { user, first } = await fixtures();
    const order = await service.create(user.id, {
      items: [{ productId: first.id, quantity: 1 }],
    });
    let started: () => void = () => undefined;
    let release: () => void = () => undefined;
    const providerStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const providerRelease = new Promise<void>((resolve) => {
      release = resolve;
    });
    paymentProvider.process.mockImplementation(async () => {
      started();
      await providerRelease;
      return 'SUCCEEDED';
    });
    const pay = payments.create(user.id, {
      orderId: order.data.id,
      method: 'CARD',
    });
    await Promise.race([
      providerStarted,
      pay.then(
        () => {
          throw new Error('Payment completed before the provider started');
        },
        (error: unknown) => {
          throw error;
        },
      ),
    ]);
    const cancel = service.cancelOrder(order.data.id, user.id, 'CUSTOMER');
    release();
    const [paid, cancelled] = await Promise.allSettled([pay, cancel]);
    expect(paid.status === 'fulfilled' && paid.value.data.status).toBe(
      'SUCCEEDED',
    );
    expect(cancelled.status === 'rejected' && cancelled.reason).toBeInstanceOf(
      ConflictException,
    );
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.data.id } }))
        .status,
    ).toBe('PENDING');
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
        .stock,
    ).toBe(0);
    expect(
      await prisma.orderStatusHistory.count({
        where: { orderId: order.data.id },
      }),
    ).toBe(1);
    await expect(
      service.updateStatus(order.data.id, 'CANCELLED', user.id),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects payment after cancellation', async () => {
    const { user, first } = await fixtures();
    const order = await service.create(user.id, {
      items: [{ productId: first.id, quantity: 1 }],
    });

    await service.cancelOrder(order.data.id, user.id, 'CUSTOMER');
    await expect(
      payments.create(user.id, { orderId: order.data.id, method: 'CARD' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(
      await prisma.payment.count({ where: { orderId: order.data.id } }),
    ).toBe(0);
  });

  it('allows cancellation of unpaid COD without changing its payment status', async () => {
    const { user, first } = await fixtures();
    const order = await service.create(user.id, {
      items: [{ productId: first.id, quantity: 1 }],
    });
    const payment = await payments.create(user.id, {
      orderId: order.data.id,
      method: 'CASH_ON_DELIVERY',
    });
    await service.cancelOrder(order.data.id, user.id, 'CUSTOMER');
    expect(
      (
        await prisma.payment.findUniqueOrThrow({
          where: { id: payment.data.id },
        })
      ).status,
    ).toBe('PENDING');
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
        .stock,
    ).toBe(1);
  });

  it('backfills only the current status without changing existing orders or items', async () => {
    const isolatedSchema = `history_backfill_${randomUUID().replaceAll('-', '')}`;
    const db = new Client({ connectionString: databaseUrl });
    let created = false;
    await db.connect();
    try {
      await db.query(`CREATE SCHEMA "${isolatedSchema}"`);
      created = true;
      await db.query(`SET search_path TO "${isolatedSchema}"`);
      const migrations = join(process.cwd(), 'prisma', 'migrations');
      const directories = (await readdir(migrations, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      const historyMigration = '20261215100000_add_order_status_history';
      for (const dir of directories.filter((name) => name < historyMigration)) {
        await db.query(
          await readFile(join(migrations, dir, 'migration.sql'), 'utf8'),
        );
      }
      await db.query(`INSERT INTO "User" ("email", "password", "firstName", "lastName", "updatedAt")
        VALUES ('baseline@example.test', 'test', 'First', 'Last', CURRENT_TIMESTAMP)`);
      await db.query(
        `INSERT INTO "Category" ("name", "updatedAt") VALUES ('baseline', CURRENT_TIMESTAMP)`,
      );
      await db.query(`INSERT INTO "Product" ("name", "price", "stock", "categoryId", "updatedAt")
        VALUES ('baseline', 10, 2, 1, CURRENT_TIMESTAMP)`);
      await db.query(`INSERT INTO "Order" ("userId", "status", "totalAmount", "updatedAt")
        VALUES (1, 'CONFIRMED', 10, CURRENT_TIMESTAMP)`);
      await db.query(`INSERT INTO "OrderItem" ("orderId", "productId", "quantity", "unitPrice", "subtotal")
        VALUES (1, 1, 1, 10, 10)`);
      const beforeOrder = await db.query('SELECT * FROM "Order" ORDER BY "id"');
      const beforeItems = await db.query(
        'SELECT * FROM "OrderItem" ORDER BY "id"',
      );
      await db.query(
        await readFile(
          join(migrations, historyMigration, 'migration.sql'),
          'utf8',
        ),
      );
      const afterOrder = await db.query('SELECT * FROM "Order" ORDER BY "id"');
      const afterItems = await db.query(
        'SELECT * FROM "OrderItem" ORDER BY "id"',
      );
      const history = await db.query(
        'SELECT "orderId", "status", "changedBy", "createdAt" FROM "OrderStatusHistory"',
      );
      expect(afterOrder.rows).toEqual(beforeOrder.rows);
      expect(afterItems.rows).toEqual(beforeItems.rows);
      expect(history.rows).toHaveLength(1);
      expect(history.rows[0]).toMatchObject({
        orderId: 1,
        status: 'CONFIRMED',
        changedBy: null,
      });
      expect(history.rows[0].createdAt).toBeInstanceOf(Date);
    } finally {
      if (created) await db.query(`DROP SCHEMA "${isolatedSchema}" CASCADE`);
      await db.end();
    }
  });

  it('records creation, changes and cancellation with safe, ordered actors', async () => {
    const { user, first } = await fixtures();
    const admin = await prisma.user.create({
      data: {
        email: `${randomUUID()}@example.test`,
        password: 'secret',
        firstName: 'Admin',
        lastName: 'User',
        role: 'ADMIN',
      },
    });
    const order = await service.create(user.id, {
      items: [{ productId: first.id, quantity: 1 }],
    });
    await service.updateStatus(order.data.id, 'CONFIRMED', admin.id);
    await service.cancelOrder(order.data.id, admin.id, 'ADMIN');
    const result = await service.findHistory(
      order.data.id,
      user.id,
      'CUSTOMER',
    );
    expect(result.data.map((entry) => [entry.status, entry.changedBy])).toEqual(
      [
        ['PENDING', user.id],
        ['CONFIRMED', admin.id],
        ['CANCELLED', admin.id],
      ],
    );
    expect(result.data[1].changedByUser).toEqual({
      id: admin.id,
      firstName: 'Admin',
      lastName: 'User',
    });
    expect(await service.findHistory(order.data.id, admin.id, 'ADMIN')).toEqual(
      result,
    );
    await expect(
      service.findHistory(order.data.id, admin.id, 'CUSTOMER'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.cancelOrder(order.data.id, admin.id, 'ADMIN'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(
      await prisma.orderStatusHistory.count({
        where: { orderId: order.data.id },
      }),
    ).toBe(3);
  });

  it('rolls back status and stock if the history actor cannot be recorded', async () => {
    const { user, first } = await fixtures();
    const order = await service.create(user.id, {
      items: [{ productId: first.id, quantity: 1 }],
    });
    await expect(
      service.updateStatus(order.data.id, 'CONFIRMED', 2147483647),
    ).rejects.toThrow();
    await expect(
      service.cancelOrder(order.data.id, 2147483647, 'ADMIN'),
    ).rejects.toThrow();
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.data.id } }))
        .status,
    ).toBe('PENDING');
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
        .stock,
    ).toBe(0);
    const history = await prisma.orderStatusHistory.findMany({
      where: { orderId: order.data.id },
    });
    expect(history.map((entry) => entry.status)).toEqual(['PENDING']);
  });

  it('returns safe order details and stored prices only to the owner or an admin', async () => {
    const { user, first } = await fixtures();
    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: randomUUID(),
        expiresAt: new Date('2030-01-01'),
      },
    });
    const order = await service.create(user.id, {
      items: [{ productId: first.id, quantity: 1 }],
    });
    await prisma.product.update({
      where: { id: first.id },
      data: { price: '9.99', deletedAt: new Date() },
    });

    const own = await service.findOne(order.data.id, user.id, 'CUSTOMER');
    const admin = await service.findOne(order.data.id, user.id + 100, 'ADMIN');
    expect(admin).toEqual(own);
    expect(own.data.user).toEqual({
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
    });
    expect(own.data.items).toHaveLength(1);
    expect(own.data.items[0].product).toEqual({
      id: first.id,
      name: first.name,
      sku: null,
    });
    expect(own.data.items[0].unitPrice.toString()).toBe('0.1');
    expect(own.data.items[0].subtotal.toString()).toBe('0.1');
    expect(own.data.user).not.toHaveProperty('password');
    expect(own.data.user).not.toHaveProperty('refreshTokens');
    await expect(
      service.findOne(order.data.id, user.id + 100, 'CUSTOMER'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.findOne(2147483647, user.id, 'ADMIN'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lists only the customer orders with filtered pagination and safe product details', async () => {
    const { user, first } = await fixtures();
    const other = await prisma.user.create({
      data: {
        email: `${randomUUID()}@example.test`,
        password: 'secret',
        firstName: 'Other',
        lastName: 'User',
      },
    });
    const createOrder = (
      userId: number,
      status: 'PENDING' | 'CANCELLED',
      totalAmount: string,
    ) =>
      prisma.order.create({
        data: {
          userId,
          status,
          totalAmount,
          items: {
            create: [
              {
                productId: first.id,
                quantity: 1,
                unitPrice: totalAmount,
                subtotal: totalAmount,
              },
            ],
          },
        },
      });
    const higher = await createOrder(user.id, 'PENDING', '4');
    await createOrder(user.id, 'PENDING', '2');
    await createOrder(user.id, 'CANCELLED', '3');
    await createOrder(other.id, 'PENDING', '1');
    await prisma.product.update({
      where: { id: first.id },
      data: { deletedAt: new Date() },
    });

    const result = await service.findMyOrders(
      user.id,
      Object.assign(new QueryMyOrdersDto(), {
        status: 'PENDING' as const,
        page: 2,
        limit: 1,
        sortBy: 'totalAmount' as const,
        order: 'asc' as const,
      }),
    );
    expect(result.meta).toEqual({ total: 2, page: 2, limit: 1, totalPages: 2 });
    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({
      id: higher.id,
      items: [{ product: { id: first.id, name: first.name, sku: null } }],
    });
    expect(result.data[0]).not.toHaveProperty('userId');
    expect(result.data[0]).not.toHaveProperty('user');
    expect(Object.keys(result.data[0].items[0].product).sort()).toEqual([
      'id',
      'name',
      'sku',
    ]);
    expect(result.data[0].items[0].unitPrice.toString()).toBe('4');

    const distantPage = await service.findMyOrders(
      user.id,
      Object.assign(new QueryMyOrdersDto(), {
        page: Math.floor(Number.MAX_SAFE_INTEGER / 100),
        limit: 100,
      }),
    );
    expect(distantPage.data).toEqual([]);
    expect(distantPage.meta.total).toBe(3);
  });

  it('stores database price snapshots and exact totals for multiple products', async () => {
    const { user, first, second } = await fixtures();
    await prisma.product.update({
      where: { id: second.id },
      data: { stock: 2 },
    });
    const result = await service.create(user.id, {
      items: [
        { productId: first.id, quantity: 1 },
        { productId: second.id, quantity: 2 },
      ],
    });
    expect(result.data.status).toBe('PENDING');
    expect(result.data.userId).toBe(user.id);
    expect(result.data.totalAmount.toString()).toBe('0.5');
    expect(
      [...result.data.items]
        .sort((a, b) => a.productId - b.productId)
        .map((item) => item.subtotal.toString()),
    ).toEqual(['0.1', '0.4']);
    await prisma.product.update({
      where: { id: first.id },
      data: { price: '9.99' },
    });
    const snapshot = await prisma.orderItem.findFirstOrThrow({
      where: { orderId: result.data.id, productId: first.id },
    });
    expect(snapshot.unitPrice.toString()).toBe('0.1');
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
        .stock,
    ).toBe(0);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: second.id } }))
        .stock,
    ).toBe(0);
  });

  it('rolls back earlier reservations if a later product lacks stock', async () => {
    const { user, first, second } = await fixtures();
    await expect(
      service.create(user.id, {
        items: [
          { productId: first.id, quantity: 1 },
          { productId: second.id, quantity: 1 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
        .stock,
    ).toBe(1);
    expect(await prisma.order.count({ where: { userId: user.id } })).toBe(0);
    expect(
      await prisma.orderItem.count({ where: { productId: first.id } }),
    ).toBe(0);
  });

  it('rolls back reserved stock if order creation fails', async () => {
    const { first } = await fixtures();
    await expect(
      service.create(2147483647, {
        items: [{ productId: first.id, quantity: 1 }],
      }),
    ).rejects.toThrow();
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
        .stock,
    ).toBe(1);
    expect(
      await prisma.orderItem.count({ where: { productId: first.id } }),
    ).toBe(0);
  });

  it('allows only one concurrent purchase of the last unit', async () => {
    const { user, first } = await fixtures();
    const dto = { items: [{ productId: first.id, quantity: 1 }] };
    const results = await Promise.allSettled([
      service.create(user.id, dto),
      service.create(user.id, dto),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(
      BadRequestException,
    );
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
        .stock,
    ).toBe(0);
    expect(await prisma.order.count({ where: { userId: user.id } })).toBe(1);
    expect(
      await prisma.orderItem.count({ where: { productId: first.id } }),
    ).toBe(1);
  });

  it('rejects a concurrent status update that read the same old status', async () => {
    const { user, first } = await fixtures();
    const order = await service.create(user.id, {
      items: [{ productId: first.id, quantity: 1 }],
    });
    let releaseReads: () => void = () => undefined;
    const readsComplete = new Promise<void>((resolve) => {
      releaseReads = resolve;
    });
    let reads = 0;
    const synchronizedPrisma = prisma.$extends({
      query: {
        order: {
          async findUnique({ args, query }) {
            const result = await query(args);
            if (args.where.id === order.data.id) {
              reads++;
              if (reads === 2) releaseReads();
              await readsComplete;
            }
            return result;
          },
        },
      },
    });
    const statusModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: PrismaService, useValue: synchronizedPrisma },
      ],
    }).compile();
    try {
      const statusService = statusModule.get(OrdersService);
      const results = await Promise.allSettled([
        statusService.updateStatus(order.data.id, 'CONFIRMED', user.id),
        statusService.updateStatus(order.data.id, 'CANCELLED', user.id),
      ]);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const rejected = results.find((result) => result.status === 'rejected');
      expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(
        ConflictException,
      );
      const updated = await prisma.order.findUniqueOrThrow({
        where: { id: order.data.id },
      });
      expect(['CONFIRMED', 'CANCELLED']).toContain(updated.status);
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
          .stock,
      ).toBe(updated.status === 'CANCELLED' ? 1 : 0);
    } finally {
      await statusModule.close();
    }
  });

  it('rolls back cancellation and earlier stock restorations if a later product overflows', async () => {
    const { user, first, second } = await fixtures();
    await prisma.product.update({
      where: { id: second.id },
      data: { stock: 1 },
    });
    const order = await service.create(user.id, {
      items: [
        { productId: first.id, quantity: 1 },
        { productId: second.id, quantity: 1 },
      ],
    });
    await prisma.product.update({
      where: { id: second.id },
      data: { stock: 2147483647 },
    });
    await expect(
      service.cancelOrder(order.data.id, user.id, 'CUSTOMER'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.data.id } }))
        .status,
    ).toBe('PENDING');
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
        .stock,
    ).toBe(0);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: second.id } }))
        .stock,
    ).toBe(2147483647);
  });

  it('restores reserved quantities, including soft-deleted products, without changing price snapshots', async () => {
    const { user, first, second } = await fixtures();
    await prisma.product.update({
      where: { id: second.id },
      data: { stock: 2 },
    });
    const order = await service.create(user.id, {
      items: [
        { productId: first.id, quantity: 1 },
        { productId: second.id, quantity: 2 },
      ],
    });
    await prisma.product.update({
      where: { id: first.id },
      data: { deletedAt: new Date(), isActive: false, price: '9.99' },
    });
    const cancelled = await service.cancelOrder(
      order.data.id,
      user.id,
      'CUSTOMER',
    );
    expect(cancelled.data.status).toBe('CANCELLED');
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
        .stock,
    ).toBe(1);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: second.id } }))
        .stock,
    ).toBe(2);
    const items = await prisma.orderItem.findMany({
      where: { orderId: order.data.id },
      orderBy: { productId: 'asc' },
    });
    expect(
      items.map((item) => [
        item.quantity,
        item.unitPrice.toString(),
        item.subtotal.toString(),
      ]),
    ).toEqual([
      [1, '0.1', '0.1'],
      [2, '0.2', '0.4'],
    ]);
  });

  it('restores stock once when cancellation endpoints run concurrently', async () => {
    const { user, first } = await fixtures();
    const order = await service.create(user.id, {
      items: [{ productId: first.id, quantity: 1 }],
    });
    let releaseReads: () => void = () => undefined;
    const readsComplete = new Promise<void>((resolve) => {
      releaseReads = resolve;
    });
    let reads = 0;
    const synchronizedPrisma = prisma.$extends({
      query: {
        order: {
          async findUnique({ args, query }) {
            const result = await query(args);
            if (args.where.id === order.data.id) {
              reads++;
              if (reads === 2) releaseReads();
              await readsComplete;
            }
            return result;
          },
        },
      },
    });
    const statusModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: PrismaService, useValue: synchronizedPrisma },
      ],
    }).compile();
    try {
      const statusService = statusModule.get(OrdersService);
      const results = await Promise.allSettled([
        statusService.cancelOrder(order.data.id, user.id, 'CUSTOMER'),
        statusService.updateStatus(order.data.id, 'CANCELLED', user.id),
      ]);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const rejected = results.find((result) => result.status === 'rejected');
      expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(
        ConflictException,
      );
      expect(
        (await prisma.order.findUniqueOrThrow({ where: { id: order.data.id } }))
          .status,
      ).toBe('CANCELLED');
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
          .stock,
      ).toBe(1);
      await expect(
        service.cancelOrder(order.data.id, user.id, 'CUSTOMER'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: first.id } }))
          .stock,
      ).toBe(1);
    } finally {
      await statusModule.close();
    }
  });
});
