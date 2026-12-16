import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  type INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { createSwaggerDocument } from '../common/swagger/swagger.config.js';
import { OrderStatus, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PrismaExceptionFilter } from '../prisma/prisma-exception.filter.js';
import { OrdersService } from './orders.service.js';
import { InventoryService } from '../inventory/inventory.service.js';

describe('Orders API', () => {
  let app: INestApplication;
  let customerToken: string;
  let otherCustomerToken: string;
  let adminToken: string;
  const orders = {
    create: vi.fn(),
    findAll: vi.fn(),
    findMyOrders: vi.fn(),
    findOne: vi.fn(),
    findHistory: vi.fn(),
    updateStatus: vi.fn(),
    cancelOrder: vi.fn(),
  };
  const prisma = {
    user: {
      findUnique: vi.fn(({ where }: { where: { id: number } }) => ({
        id: where.id,
        email: 'test@example.com',
        role: where.id === 2 ? 'ADMIN' : 'CUSTOMER',
        isActive: true,
      })),
    },
  };

  beforeAll(async () => {
    vi.stubEnv('JWT_SECRET', 'orders-integration-test-secret');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(OrdersService)
      .useValue(orders)
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: true,
      }),
    );
    app.useGlobalFilters(new PrismaExceptionFilter());
    await app.init();
    const jwt = module.get(JwtService);
    customerToken = await jwt.signAsync(
      { sub: 1, email: 'test@example.com', role: 'CUSTOMER' },
      { secret: process.env.JWT_SECRET },
    );
    adminToken = await jwt.signAsync(
      { sub: 2, email: 'test@example.com', role: 'ADMIN' },
      { secret: process.env.JWT_SECRET },
    );
    otherCustomerToken = await jwt.signAsync(
      { sub: 3, email: 'test@example.com', role: 'CUSTOMER' },
      { secret: process.env.JWT_SECRET },
    );
  });

  describe('GET /orders/:id', () => {
    let detailModule: TestingModule;
    const order = {
      id: 8,
      userId: 1,
      status: 'PENDING',
      totalAmount: new Prisma.Decimal('20'),
      createdAt: new Date('2026-01-01T12:00:00Z'),
      updatedAt: new Date('2026-01-01T12:00:00Z'),
      user: {
        id: 1,
        email: 'customer@example.com',
        firstName: 'First',
        lastName: 'Last',
      },
      items: [
        {
          id: 1,
          productId: 3,
          quantity: 2,
          unitPrice: new Prisma.Decimal('10'),
          subtotal: new Prisma.Decimal('20'),
          product: { id: 3, name: 'Item', sku: null },
        },
      ],
    };
    const prisma = {
      user: {
        findUnique: vi.fn(({ where }: { where: { id: number } }) => ({
          id: where.id,
          email: 'test@example.com',
          role: where.id === 2 ? 'ADMIN' : 'CUSTOMER',
          isActive: true,
        })),
      },
      order: {
        findUnique: vi.fn(({ where }: { where: { id: number } }) =>
          where.id === 8 ? order : null,
        ),
      },
    };

    beforeAll(async () => {
      detailModule = await Test.createTestingModule({
        providers: [
          OrdersService,
          { provide: PrismaService, useValue: prisma },
        ],
      }).compile();
      const service = detailModule.get(OrdersService);
      orders.findOne.mockImplementation(
        (id: number, userId: number, role: 'CUSTOMER' | 'ADMIN') =>
          service.findOne(id, userId, role),
      );
    });

    describe('PATCH /orders/:id/status', () => {
      let status: OrderStatus;
      let statusModule: TestingModule;
      const tx = {
        $queryRaw: vi.fn(),
        order: {
          findUnique: vi.fn(),
          updateMany: vi.fn(),
          findUniqueOrThrow: vi.fn(),
        },
        orderStatusHistory: { create: vi.fn() },
        shipment: {
          findUnique: vi.fn().mockResolvedValue(null),
          updateMany: vi.fn(),
        },
        shipmentStatusHistory: { create: vi.fn() },
        payment: { findUnique: vi.fn() },
      };

      beforeAll(async () => {
        const inventory = {
          releaseForOrder: vi.fn().mockResolvedValue(1),
          restockLegacyCancelledOrder: vi.fn(),
          deductForOrder: vi.fn(),
        };
        statusModule = await Test.createTestingModule({
          providers: [
            OrdersService,
            {
              provide: PrismaService,
              useValue: {
                $transaction: (callback: (transaction: typeof tx) => unknown) =>
                  callback(tx),
              },
            },
            { provide: InventoryService, useValue: inventory },
          ],
        }).compile();
      });

      beforeEach(() => {
        status = OrderStatus.PENDING;
        tx.order.findUnique.mockImplementation(({ where }) =>
          where.id === 8 ? { status, items: [] } : null,
        );
        tx.order.updateMany.mockImplementation(({ where, data }) => {
          if (where.status !== status) return { count: 0 };
          status = data.status;
          return { count: 1 };
        });
        tx.order.findUniqueOrThrow.mockImplementation(() => ({
          id: 8,
          userId: 1,
          status,
          totalAmount: new Prisma.Decimal('20'),
          createdAt: new Date('2026-01-01T12:00:00Z'),
          updatedAt: new Date('2026-01-02T12:00:00Z'),
        }));
        const service = statusModule.get(OrdersService);
        orders.updateStatus.mockImplementation(
          (id: number, next: OrderStatus, userId: number) =>
            service.updateStatus(id, next, userId),
        );
      });

      afterAll(async () => {
        await statusModule.close();
      });

      it('applies the fulfillment transitions and rejects changes after delivery', async () => {
        for (const next of [
          'CONFIRMED',
          'PROCESSING',
          'SHIPPED',
          'DELIVERED',
        ]) {
          const response = await request(app.getHttpServer())
            .patch('/orders/8/status')
            .auth(adminToken, { type: 'bearer' })
            .send({ status: next })
            .expect(200);
          expect(response.body.data.status).toBe(next);
        }
        await request(app.getHttpServer())
          .patch('/orders/8/status')
          .auth(adminToken, { type: 'bearer' })
          .send({ status: 'CANCELLED' })
          .expect(400);
      });

      it('allows cancellation and rejects later transitions', async () => {
        await request(app.getHttpServer())
          .patch('/orders/8/status')
          .auth(adminToken, { type: 'bearer' })
          .send({ status: 'CANCELLED' })
          .expect(200);
        await request(app.getHttpServer())
          .patch('/orders/8/status')
          .auth(adminToken, { type: 'bearer' })
          .send({ status: 'CONFIRMED' })
          .expect(400);
      });

      it('returns 400 for an invalid transition and 404 for a missing order', async () => {
        await request(app.getHttpServer())
          .patch('/orders/8/status')
          .auth(adminToken, { type: 'bearer' })
          .send({ status: 'SHIPPED' })
          .expect(400);
        await request(app.getHttpServer())
          .patch('/orders/999/status')
          .auth(adminToken, { type: 'bearer' })
          .send({ status: 'CONFIRMED' })
          .expect(404);
      });
    });

    afterAll(async () => {
      await detailModule.close();
    });

    it('lets the owner and an admin read safe order details and price snapshots', async () => {
      for (const token of [customerToken, adminToken]) {
        const response = await request(app.getHttpServer())
          .get('/orders/8')
          .auth(token, { type: 'bearer' })
          .expect(200);
        expect(response.body.data).toMatchObject({
          id: 8,
          user: {
            id: 1,
            email: 'customer@example.com',
            firstName: 'First',
            lastName: 'Last',
          },
          items: [
            {
              product: { id: 3, name: 'Item', sku: null },
              unitPrice: '10',
              subtotal: '20',
            },
          ],
        });
        expect(response.body.data.user).not.toHaveProperty('password');
        expect(response.body.data.user).not.toHaveProperty('refreshTokens');
      }
    });

    it('forbids another customer and requires authentication', async () => {
      await request(app.getHttpServer())
        .get('/orders/8')
        .auth(otherCustomerToken, { type: 'bearer' })
        .expect(403);
      await request(app.getHttpServer()).get('/orders/8').expect(401);
    });

    it.each(['abc', '1.5', '0', '-1', '2147483648'])(
      'rejects invalid ID %s',
      async (id) => {
        await request(app.getHttpServer())
          .get(`/orders/${id}`)
          .auth(customerToken, { type: 'bearer' })
          .expect(400);
      },
    );

    it('returns 404 for an unknown order', async () => {
      await request(app.getHttpServer())
        .get('/orders/999')
        .auth(customerToken, { type: 'bearer' })
        .expect(404);
    });

    it('documents the route, safe response, and errors', () => {
      const document = createSwaggerDocument(app);
      const operation = document.paths['/orders/{id}']?.get;
      expect(document.security).toEqual([{ bearer: [] }]);
      expect(operation?.description).toContain(
        'administrators can view any order',
      );
      for (const status of ['200', '400', '401', '403', '404']) {
        expect(operation?.responses[status]).toBeDefined();
      }
      const schema = document.components?.schemas?.OrderCustomerResponseDto;
      expect(
        schema &&
          !('$ref' in schema) &&
          Object.keys(schema.properties ?? {}).sort(),
      ).toEqual(['email', 'firstName', 'id', 'lastName']);
      const notFound = operation?.responses['404'];
      expect(
        notFound &&
          !('$ref' in notFound) &&
          notFound.content?.['application/json'].examples?.http,
      ).toEqual({
        value: {
          message: 'Order with ID 1 not found',
          error: 'Not Found',
          statusCode: 404,
        },
      });
    });
  });

  beforeEach(() => {
    orders.create.mockReset();
    orders.findAll.mockReset();
    orders.updateStatus.mockReset();
    orders.findHistory.mockReset();
    orders.cancelOrder.mockReset();
    orders.findMyOrders.mockReset();
    orders.findMyOrders.mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 10, totalPages: 0 },
    });
    orders.create.mockResolvedValue({
      data: {
        id: 1,
        userId: 1,
        status: 'PENDING',
        totalAmount: new Prisma.Decimal('0.3'),
        items: [
          {
            id: 1,
            productId: 1,
            quantity: 3,
            unitPrice: new Prisma.Decimal('0.1'),
            subtotal: new Prisma.Decimal('0.3'),
          },
        ],
        createdAt: new Date('2026-01-01T12:00:00Z'),
        updatedAt: new Date('2026-01-01T12:00:00Z'),
      },
    });
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  describe('GET /orders/:id/history', () => {
    let historyModule: TestingModule;
    const history = [
      {
        id: 1,
        orderId: 8,
        status: 'PENDING',
        changedBy: 1,
        createdAt: new Date('2026-01-01T12:00:00Z'),
        changedByUser: { id: 1, firstName: 'John', lastName: 'Doe' },
      },
    ];
    const historyPrisma = {
      order: {
        findUnique: vi.fn(({ where }: { where: { id: number } }) =>
          where.id === 8 ? { userId: 1, statusHistory: history } : null,
        ),
      },
    };

    beforeAll(async () => {
      historyModule = await Test.createTestingModule({
        providers: [
          OrdersService,
          { provide: PrismaService, useValue: historyPrisma },
        ],
      }).compile();
    });

    beforeEach(() => {
      const service = historyModule.get(OrdersService);
      orders.findHistory.mockImplementation(
        (id: number, userId: number, role: 'CUSTOMER' | 'ADMIN') =>
          service.findHistory(id, userId, role),
      );
    });

    afterAll(async () => {
      await historyModule.close();
    });

    it('lets the owner and an admin read safe history', async () => {
      for (const token of [customerToken, adminToken]) {
        const response = await request(app.getHttpServer())
          .get('/orders/8/history')
          .auth(token, { type: 'bearer' })
          .expect(200);
        expect(response.body.data).toEqual([
          {
            id: 1,
            orderId: 8,
            status: 'PENDING',
            changedBy: 1,
            createdAt: '2026-01-01T12:00:00.000Z',
            changedByUser: { id: 1, firstName: 'John', lastName: 'Doe' },
          },
        ]);
      }
    });

    it('rejects unauthorized users and missing orders', async () => {
      await request(app.getHttpServer()).get('/orders/8/history').expect(401);
      await request(app.getHttpServer())
        .get('/orders/8/history')
        .auth(otherCustomerToken, { type: 'bearer' })
        .expect(403);
      await request(app.getHttpServer())
        .get('/orders/999/history')
        .auth(adminToken, { type: 'bearer' })
        .expect(404);
      await request(app.getHttpServer())
        .get('/orders/abc/history')
        .auth(adminToken, { type: 'bearer' })
        .expect(400);
    });

    it('documents the history response and authorization errors', () => {
      const document = createSwaggerDocument(app);
      const operation = document.paths['/orders/{id}/history']?.get;
      expect(document.security).toEqual([{ bearer: [] }]);
      for (const status of ['200', '400', '401', '403', '404']) {
        expect(operation?.responses[status]).toBeDefined();
      }
      const schema = document.components?.schemas?.OrderHistoryActorResponseDto;
      expect(
        schema &&
          !('$ref' in schema) &&
          Object.keys(schema.properties ?? {}).sort(),
      ).toEqual(['firstName', 'id', 'lastName']);
    });
  });

  describe('cancellation with the real service', () => {
    let status: OrderStatus;
    let stock: number;
    let cancelModule: TestingModule;
    const tx = {
      $queryRaw: vi.fn(),
      order: {
        findUnique: vi.fn(),
        updateMany: vi.fn(),
        findUniqueOrThrow: vi.fn(),
      },
      product: { updateMany: vi.fn() },
      orderStatusHistory: { create: vi.fn() },
      shipment: {
        findUnique: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn(),
      },
      shipmentStatusHistory: { create: vi.fn() },
      payment: { findUnique: vi.fn() },
    };

    beforeAll(async () => {
      const inventory = {
        releaseForOrder: vi.fn(async (_tx, _orderId) => {
          stock += 2;
          return 1;
        }),
        restockLegacyCancelledOrder: vi.fn(),
        deductForOrder: vi.fn(),
      };
      cancelModule = await Test.createTestingModule({
        providers: [
          OrdersService,
          {
            provide: PrismaService,
            useValue: {
              $transaction: (callback: (transaction: typeof tx) => unknown) =>
                callback(tx),
            },
          },
          { provide: InventoryService, useValue: inventory },
        ],
      }).compile();
    });

    beforeEach(() => {
      status = 'PENDING';
      stock = 0;
      tx.order.findUnique.mockImplementation(({ where }) =>
        where.id === 8
          ? { userId: 1, status, items: [{ productId: 3, quantity: 2 }] }
          : null,
      );
      tx.order.updateMany.mockImplementation(({ where, data }) => {
        if (where.status !== status) return { count: 0 };
        status = data.status;
        return { count: 1 };
      });
      tx.product.updateMany.mockImplementation(({ data }) => {
        stock += data.stock.increment;
        return { count: 1 };
      });
      tx.order.findUniqueOrThrow.mockImplementation(() => ({
        id: 8,
        userId: 1,
        status,
        totalAmount: new Prisma.Decimal('20'),
        createdAt: new Date('2026-01-01T12:00:00Z'),
        updatedAt: new Date('2026-01-02T12:00:00Z'),
      }));
      const service = cancelModule.get(OrdersService);
      orders.cancelOrder.mockImplementation(
        (id: number, userId: number, role: 'CUSTOMER' | 'ADMIN') =>
          service.cancelOrder(id, userId, role),
      );
    });

    afterAll(async () => {
      await cancelModule.close();
    });

    it('lets the owner cancel once, but forbids another customer', async () => {
      await request(app.getHttpServer())
        .patch('/orders/8/cancel')
        .auth(otherCustomerToken, { type: 'bearer' })
        .expect(403);
      expect(stock).toBe(0);
      const response = await request(app.getHttpServer())
        .patch('/orders/8/cancel')
        .auth(customerToken, { type: 'bearer' })
        .expect(200);
      expect(response.body.data).toMatchObject({
        id: 8,
        status: 'CANCELLED',
        totalAmount: '20',
      });
      expect(stock).toBe(2);
      await request(app.getHttpServer())
        .patch('/orders/8/cancel')
        .auth(customerToken, { type: 'bearer' })
        .expect(409);
      expect(stock).toBe(2);
    });

    it('allows only an admin to cancel a confirmed order', async () => {
      status = 'CONFIRMED';
      await request(app.getHttpServer())
        .patch('/orders/8/cancel')
        .auth(customerToken, { type: 'bearer' })
        .expect(409);
      await request(app.getHttpServer())
        .patch('/orders/8/cancel')
        .auth(adminToken, { type: 'bearer' })
        .expect(200);
      expect(stock).toBe(2);
      await request(app.getHttpServer())
        .patch('/orders/999/cancel')
        .auth(adminToken, { type: 'bearer' })
        .expect(404);
    });
  });

  it.each([
    ['CUSTOMER', () => customerToken, 1],
    ['ADMIN', () => adminToken, 2],
  ])(
    'passes the authenticated %s identity to cancellation',
    async (_role, token, userId) => {
      orders.cancelOrder.mockResolvedValue({
        data: { id: 8, userId: 1, status: 'CANCELLED' },
      });
      const response = await request(app.getHttpServer())
        .patch('/orders/8/cancel')
        .auth(token(), { type: 'bearer' })
        .expect(200);
      expect(orders.cancelOrder).toHaveBeenCalledWith(8, userId, _role);
      expect(response.body.data).toEqual({
        id: 8,
        userId: 1,
        status: 'CANCELLED',
      });
    },
  );

  it('requires authentication for cancellation', async () => {
    await request(app.getHttpServer()).patch('/orders/8/cancel').expect(401);
    expect(orders.cancelOrder).not.toHaveBeenCalled();
  });

  it.each(['abc', '0', '-1', '2147483648'])(
    'rejects invalid cancellation ID %s',
    async (id) => {
      await request(app.getHttpServer())
        .patch(`/orders/${id}/cancel`)
        .auth(customerToken, { type: 'bearer' })
        .expect(400);
      expect(orders.cancelOrder).not.toHaveBeenCalled();
    },
  );

  it.each([
    [new ForbiddenException('Forbidden'), 403],
    [new NotFoundException('Order not found'), 404],
    [new ConflictException('Order is no longer cancellable'), 409],
  ])('maps cancellation domain errors', async (error, status) => {
    orders.cancelOrder.mockRejectedValue(error);
    await request(app.getHttpServer())
      .patch('/orders/8/cancel')
      .auth(customerToken, { type: 'bearer' })
      .expect(status);
  });

  it('documents cancellation access, response and errors', () => {
    const document = createSwaggerDocument(app);
    const operation = document.paths['/orders/{id}/cancel']?.patch;
    expect(document.security).toEqual([{ bearer: [] }]);
    expect(operation?.description).toContain('Customers can cancel');
    for (const status of ['200', '400', '401', '403', '404', '409']) {
      expect(operation?.responses[status]).toBeDefined();
    }
    const notFound = operation?.responses['404'];
    const conflict = operation?.responses['409'];
    expect(
      notFound &&
        !('$ref' in notFound) &&
        notFound.content?.['application/json'].examples?.http,
    ).toEqual({
      value: {
        message: 'Order with ID 1 not found',
        error: 'Not Found',
        statusCode: 404,
      },
    });
    expect(
      conflict &&
        !('$ref' in conflict) &&
        conflict.content?.['application/json'].examples?.http,
    ).toEqual({
      value: {
        message: 'Order is no longer cancellable',
        error: 'Conflict',
        statusCode: 409,
      },
    });
  });

  it('lets an admin update an order and returns only safe status fields', async () => {
    orders.updateStatus.mockResolvedValue({
      data: {
        id: 8,
        userId: 1,
        status: 'CONFIRMED',
        totalAmount: new Prisma.Decimal('20'),
        createdAt: new Date('2026-01-01T12:00:00Z'),
        updatedAt: new Date('2026-01-02T12:00:00Z'),
      },
    });
    const response = await request(app.getHttpServer())
      .patch('/orders/8/status')
      .auth(adminToken, { type: 'bearer' })
      .send({ status: 'CONFIRMED' })
      .expect(200);
    expect(orders.updateStatus).toHaveBeenCalledWith(8, 'CONFIRMED', 2);
    expect(response.body.data).toEqual({
      id: 8,
      userId: 1,
      status: 'CONFIRMED',
      totalAmount: '20',
      createdAt: '2026-01-01T12:00:00.000Z',
      updatedAt: '2026-01-02T12:00:00.000Z',
    });
  });

  it('requires an authenticated admin for status changes', async () => {
    const body = { status: 'CONFIRMED' };
    await request(app.getHttpServer())
      .patch('/orders/8/status')
      .send(body)
      .expect(401);
    await request(app.getHttpServer())
      .patch('/orders/8/status')
      .auth(customerToken, { type: 'bearer' })
      .send(body)
      .expect(403);
    expect(orders.updateStatus).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { status: null },
    { status: 'UNKNOWN' },
    { status: 'CONFIRMED', userId: 1 },
  ])('rejects invalid status body %#', async (body) => {
    await request(app.getHttpServer())
      .patch('/orders/8/status')
      .auth(adminToken, { type: 'bearer' })
      .send(body)
      .expect(400);
    expect(orders.updateStatus).not.toHaveBeenCalled();
  });

  it.each(['abc', '1.5', '0', '-1', '2147483648'])(
    'rejects invalid status order ID %s',
    async (id) => {
      await request(app.getHttpServer())
        .patch(`/orders/${id}/status`)
        .auth(adminToken, { type: 'bearer' })
        .send({ status: 'CONFIRMED' })
        .expect(400);
      expect(orders.updateStatus).not.toHaveBeenCalled();
    },
  );

  it.each([
    [new BadRequestException('Invalid transition'), 400],
    [new NotFoundException('Order not found'), 404],
    [new ConflictException('Order status changed concurrently'), 409],
  ])('returns status update domain errors', async (error, status) => {
    orders.updateStatus.mockRejectedValue(error);
    const response = await request(app.getHttpServer())
      .patch('/orders/8/status')
      .auth(adminToken, { type: 'bearer' })
      .send({ status: 'CONFIRMED' })
      .expect(status);
    expect(response.body.message).toBe(error.message);
  });

  it('documents status update authentication, body, response and errors', () => {
    const document = createSwaggerDocument(app);
    const operation = document.paths['/orders/{id}/status']?.patch;
    expect(document.security).toEqual([{ bearer: [] }]);
    expect(operation?.description).toContain('Required role: ADMIN');
    expect(operation?.requestBody).toBeDefined();
    for (const status of ['200', '400', '401', '403', '404', '409']) {
      expect(operation?.responses[status]).toBeDefined();
    }
    const schema = document.components?.schemas?.OrderStatusResponseDto;
    expect(
      schema &&
        !('$ref' in schema) &&
        Object.keys(schema.properties ?? {}).sort(),
    ).toEqual([
      'createdAt',
      'id',
      'status',
      'totalAmount',
      'updatedAt',
      'userId',
    ]);
  });

  it('lets admins list orders with transformed pagination and filters', async () => {
    orders.findAll.mockResolvedValue({
      data: [
        {
          id: 8,
          userId: 1,
          status: 'SHIPPED',
          totalAmount: new Prisma.Decimal('12'),
          user: {
            id: 1,
            email: 'customer@example.com',
            firstName: 'John',
            lastName: 'Doe',
          },
          items: [
            {
              id: 1,
              productId: 3,
              quantity: 2,
              unitPrice: new Prisma.Decimal('6'),
              subtotal: new Prisma.Decimal('12'),
              product: { id: 3, name: 'Item', sku: null },
            },
          ],
          createdAt: new Date('2026-01-01T12:00:00Z'),
          updatedAt: new Date('2026-01-01T12:00:00Z'),
        },
      ],
      meta: { total: 6, page: 2, limit: 5, totalPages: 2 },
    });
    const response = await request(app.getHttpServer())
      .get(
        '/orders?page=2&limit=5&status=SHIPPED&userId=1&sortBy=totalAmount&order=asc',
      )
      .auth(adminToken, { type: 'bearer' })
      .expect(200);
    expect(orders.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 2,
        limit: 5,
        status: 'SHIPPED',
        userId: 1,
        sortBy: 'totalAmount',
        order: 'asc',
      }),
    );
    expect(response.body.data[0]).toMatchObject({
      userId: 1,
      totalAmount: '12',
      user: {
        id: 1,
        email: 'customer@example.com',
        firstName: 'John',
        lastName: 'Doe',
      },
      items: [
        {
          unitPrice: '6',
          subtotal: '12',
          product: { id: 3, name: 'Item', sku: null },
        },
      ],
    });
    expect(response.body.data[0].user).not.toHaveProperty('password');
    expect(response.body.data[0].user).not.toHaveProperty('refreshTokens');
    expect(response.body.meta).toEqual({
      total: 6,
      page: 2,
      limit: 5,
      totalPages: 2,
    });
  });

  it('requires an authenticated admin to list all orders', async () => {
    await request(app.getHttpServer()).get('/orders').expect(401);
    await request(app.getHttpServer())
      .get('/orders')
      .auth(customerToken, { type: 'bearer' })
      .expect(403);
    expect(orders.findAll).not.toHaveBeenCalled();
  });

  it.each([
    'page=0',
    'limit=101',
    'status=INVALID',
    'userId=0',
    'userId=2147483648',
    'sortBy=userId',
    'order=sideways',
    'unknown=1',
  ])('rejects invalid admin listing query %s', async (query) => {
    await request(app.getHttpServer())
      .get(`/orders?${query}`)
      .auth(adminToken, { type: 'bearer' })
      .expect(400);
    expect(orders.findAll).not.toHaveBeenCalled();
  });

  it('documents admin listing parameters and errors', () => {
    const document = createSwaggerDocument(app);
    const operation = document.paths['/orders']?.get;
    expect(document.security).toEqual([{ bearer: [] }]);
    expect(operation?.description).toContain('Required role: ADMIN');
    expect(
      operation?.parameters
        ?.map((parameter) => ('$ref' in parameter ? '' : parameter.name))
        .sort(),
    ).toEqual(['limit', 'order', 'page', 'sortBy', 'status', 'userId']);
    for (const status of ['200', '400', '401', '403']) {
      expect(operation?.responses[status]).toBeDefined();
    }
  });

  it('allows a customer and passes only the authenticated user ID', async () => {
    const response = await request(app.getHttpServer())
      .post('/orders')
      .auth(customerToken, { type: 'bearer' })
      .send({ items: [{ productId: 1, quantity: 3 }] })
      .expect(201);
    expect(orders.create).toHaveBeenCalledWith(1, {
      items: [{ productId: 1, quantity: 3 }],
    });
    expect(response.body.data).toMatchObject({
      userId: 1,
      status: 'PENDING',
      totalAmount: '0.3',
      items: [{ unitPrice: '0.1', subtotal: '0.3' }],
    });
  });

  it('rejects unauthenticated and admin requests', async () => {
    const body = { items: [{ productId: 1, quantity: 1 }] };
    await request(app.getHttpServer()).post('/orders').send(body).expect(401);
    await request(app.getHttpServer())
      .post('/orders')
      .auth(adminToken, { type: 'bearer' })
      .send(body)
      .expect(403);
    expect(orders.create).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { items: [] },
    { items: [{ productId: 1, quantity: 0 }] },
    {
      items: [
        { productId: 1, quantity: 1 },
        { productId: 1, quantity: 1 },
      ],
    },
    { items: [{ productId: 1, quantity: 1, unitPrice: 0 }] },
    { items: [{ productId: 1, quantity: 1, stock: 10 }] },
    { items: [{ productId: 1, quantity: 1 }], userId: 2 },
    { items: [{ productId: 1, quantity: 1 }], totalAmount: 0 },
  ])('rejects invalid request %#', async (body) => {
    await request(app.getHttpServer())
      .post('/orders')
      .auth(customerToken, { type: 'bearer' })
      .send(body)
      .expect(400);
    expect(orders.create).not.toHaveBeenCalled();
  });

  it('does not expose internal Prisma errors', async () => {
    orders.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('sensitive database detail', {
        code: 'P2028',
        clientVersion: '7.10.1',
      }),
    );
    const response = await request(app.getHttpServer())
      .post('/orders')
      .auth(customerToken, { type: 'bearer' })
      .send({ items: [{ productId: 1, quantity: 1 }] })
      .expect(500);
    expect(response.body.message).toBe('Database error');
    expect(JSON.stringify(response.body)).not.toContain(
      'sensitive database detail',
    );
  });

  it.each([
    { error: new BadRequestException('Insufficient stock'), status: 400 },
    { error: new NotFoundException('Product not found'), status: 404 },
  ])(
    'returns domain errors without exposing database errors',
    async ({ error, status }) => {
      orders.create.mockRejectedValue(error);
      const response = await request(app.getHttpServer())
        .post('/orders')
        .auth(customerToken, { type: 'bearer' })
        .send({ items: [{ productId: 1, quantity: 1 }] })
        .expect(status);
      expect(response.body.message).toBe(error.message);
    },
  );

  it('documents the request, response, customer role and errors', () => {
    const document = createSwaggerDocument(app);
    const operation = document.paths['/orders']?.post;
    expect(document.security).toEqual([{ bearer: [] }]);
    expect(operation?.description).toContain('Required role: CUSTOMER');
    expect(operation?.requestBody).toBeDefined();
    for (const status of ['201', '400', '401', '403', '404']) {
      expect(operation?.responses[status]).toBeDefined();
    }
    expect(operation?.tags).toContain('Orders');
  });

  it('lists orders only for the authenticated customer and transforms filters', async () => {
    orders.findMyOrders.mockResolvedValue({
      data: [
        {
          id: 8,
          status: 'SHIPPED',
          totalAmount: new Prisma.Decimal('12'),
          items: [
            {
              id: 4,
              productId: 3,
              quantity: 2,
              unitPrice: new Prisma.Decimal('6'),
              subtotal: new Prisma.Decimal('12'),
              product: { id: 3, name: 'Item', sku: null },
            },
          ],
          createdAt: new Date('2026-01-01T12:00:00Z'),
          updatedAt: new Date('2026-01-01T12:00:00Z'),
        },
      ],
      meta: { total: 6, page: 2, limit: 5, totalPages: 2 },
    });
    const response = await request(app.getHttpServer())
      .get(
        '/orders/my-orders?page=2&limit=5&status=SHIPPED&sortBy=totalAmount&order=asc',
      )
      .auth(customerToken, { type: 'bearer' })
      .expect(200);
    expect(orders.findMyOrders).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        page: 2,
        limit: 5,
        status: 'SHIPPED',
        sortBy: 'totalAmount',
        order: 'asc',
      }),
    );
    expect(response.body).toMatchObject({
      data: [
        {
          id: 8,
          totalAmount: '12',
          items: [
            {
              unitPrice: '6',
              subtotal: '12',
              product: { id: 3, name: 'Item', sku: null },
            },
          ],
        },
      ],
      meta: { total: 6, page: 2, limit: 5, totalPages: 2 },
    });
    expect(response.body.data[0]).not.toHaveProperty('userId');
  });

  it('requires authentication and the customer role for listing', async () => {
    await request(app.getHttpServer()).get('/orders/my-orders').expect(401);
    await request(app.getHttpServer())
      .get('/orders/my-orders')
      .auth(adminToken, { type: 'bearer' })
      .expect(403);
    expect(orders.findMyOrders).not.toHaveBeenCalled();
  });

  it.each([
    'page=0',
    'page=abc',
    'limit=101',
    'status=INVALID',
    'sortBy=userId',
    'order=sideways',
    'userId=2',
    'page=2&userId=2',
  ])('rejects invalid or unauthorized query %s', async (query) => {
    await request(app.getHttpServer())
      .get(`/orders/my-orders?${query}`)
      .auth(customerToken, { type: 'bearer' })
      .expect(400);
    expect(orders.findMyOrders).not.toHaveBeenCalled();
  });

  it('documents listing parameters, response, customer role and errors', () => {
    const document = createSwaggerDocument(app);
    const operation = document.paths['/orders/my-orders']?.get;
    expect(document.security).toEqual([{ bearer: [] }]);
    expect(operation?.description).toContain('Required role: CUSTOMER');
    expect(
      operation?.parameters
        ?.map((parameter) => ('$ref' in parameter ? '' : parameter.name))
        .sort(),
    ).toEqual(['limit', 'order', 'page', 'sortBy', 'status']);
    for (const status of ['200', '400', '401', '403']) {
      expect(operation?.responses[status]).toBeDefined();
    }
    const schema = document.components?.schemas?.MyOrderResponseDto;
    expect(schema && !('$ref' in schema) && schema.properties).toHaveProperty(
      'items',
    );
    expect(
      schema && !('$ref' in schema) && schema.properties,
    ).not.toHaveProperty('userId');
  });
});
