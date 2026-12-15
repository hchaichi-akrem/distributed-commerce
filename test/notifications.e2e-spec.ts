import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createSwaggerDocument } from '../src/common/swagger/swagger.config.js';

type Row = {
  id: number;
  userId: number;
  type: string;
  title: string;
  message: string;
  data: null;
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
};
type Where = { id?: number; userId?: number; isRead?: boolean; type?: string };

describe('Notifications API (e2e)', () => {
  let app: INestApplication<App>;
  let customer: string;
  let otherCustomer: string;
  let admin: string;
  let rows: Row[];
  const matches = (row: Row, where: Where) =>
    Object.entries(where).every(
      ([key, value]) => row[key as keyof Row] === value,
    );
  const prisma = {
    user: {
      findUnique: vi.fn(({ where }: { where: { id: number } }) => ({
        id: where.id,
        email: 'test@example.test',
        role: where.id === 3 ? 'ADMIN' : 'CUSTOMER',
        isActive: true,
      })),
    },
    notification: {
      findMany: vi.fn(
        ({
          where,
          skip,
          take,
          orderBy,
        }: {
          where: Where;
          skip: number;
          take: number;
          orderBy: { createdAt: 'asc' | 'desc' }[];
        }) =>
          rows
            .filter((row) => matches(row, where))
            .sort(
              (a, b) =>
                (a.createdAt.getTime() - b.createdAt.getTime()) *
                (orderBy[0].createdAt === 'asc' ? 1 : -1),
            )
            .slice(skip, skip + take),
      ),
      count: vi.fn(
        ({ where }: { where: Where }) =>
          rows.filter((row) => matches(row, where)).length,
      ),
      findFirst: vi.fn(
        ({ where }: { where: Where }) =>
          rows.find((row) => matches(row, where)) ?? null,
      ),
      update: vi.fn(({ where, data }: { where: Where; data: Partial<Row> }) => {
        const row = rows.find((item) => matches(item, where));
        if (!row) throw new Error('row not found');
        Object.assign(row, data);
        return { ...row };
      }),
      updateMany: vi.fn(
        ({ where, data }: { where: Where; data: Partial<Row> }) => {
          const selected = rows.filter((row) => matches(row, where));
          for (const row of selected) Object.assign(row, data);
          return { count: selected.length };
        },
      ),
      delete: vi.fn(({ where }: { where: Where }) => {
        const index = rows.findIndex((row) => matches(row, where));
        if (index < 0) throw new Error('row not found');
        return rows.splice(index, 1)[0];
      }),
      deleteMany: vi.fn(({ where }: { where: Where }) => {
        const removed = rows.filter((row) => matches(row, where)).length;
        rows = rows.filter((row) => !matches(row, where));
        return { count: removed };
      }),
    },
    $transaction: vi.fn((callback: (tx: typeof prisma) => unknown) =>
      callback(prisma),
    ),
  };

  beforeAll(async () => {
    vi.stubEnv('JWT_SECRET', 'notifications-e2e-test-secret');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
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
    await app.init();
    const jwt = module.get(JwtService);
    const sign = (sub: number) =>
      jwt.signAsync(
        {
          sub,
          email: 'test@example.test',
          role: sub === 3 ? 'ADMIN' : 'CUSTOMER',
        },
        { secret: process.env.JWT_SECRET },
      );
    [customer, otherCustomer, admin] = await Promise.all([
      sign(1),
      sign(2),
      sign(3),
    ]);
  });

  beforeEach(() => {
    const row = (
      id: number,
      userId: number,
      type: string,
      isRead = false,
    ): Row => ({
      id,
      userId,
      type,
      title: 'Title',
      message: 'Message',
      data: null,
      isRead,
      readAt: isRead ? new Date('2026-01-02T00:00:00Z') : null,
      createdAt: new Date(`2026-01-0${id}T00:00:00Z`),
    });
    rows = [
      row(1, 1, 'ORDER_CREATED'),
      row(2, 1, 'PAYMENT_FAILED', true),
      row(3, 2, 'ORDER_CREATED'),
      row(4, 3, 'LOW_STOCK'),
    ];
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it.each([
    ['get', '/notifications'],
    ['get', '/notifications/unread-count'],
    ['get', '/notifications/1'],
    ['patch', '/notifications/1/read'],
    ['patch', '/notifications/read-all'],
    ['delete', '/notifications/1'],
    ['delete', '/notifications/read'],
  ] as const)('requires authentication for %s %s', async (method, path) => {
    await request(app.getHttpServer())[method](path).expect(401);
  });

  it('lists only the caller’s records with pagination, filters and stable metadata', async () => {
    const first = await request(app.getHttpServer())
      .get('/notifications')
      .auth(customer, { type: 'bearer' })
      .query({ page: 1, limit: 1 })
      .expect(200);
    expect(first.body).toMatchObject({
      data: [{ id: 2, userId: 1 }],
      meta: { total: 2, page: 1, limit: 1, totalPages: 2 },
    });
    const filtered = await request(app.getHttpServer())
      .get('/notifications')
      .auth(customer, { type: 'bearer' })
      .query({ isRead: 'false', type: 'ORDER_CREATED' })
      .expect(200);
    expect(filtered.body.data).toMatchObject([{ id: 1, userId: 1 }]);
    expect(filtered.body.meta.total).toBe(1);
    const adminList = await request(app.getHttpServer())
      .get('/notifications')
      .auth(admin, { type: 'bearer' })
      .expect(200);
    expect(adminList.body.data.map((item: Row) => item.id)).toEqual([4]);
  });

  it('returns owner details and accurate unread counts', async () => {
    await request(app.getHttpServer())
      .get('/notifications/1')
      .auth(customer, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) =>
        expect(body.data).toMatchObject({
          id: 1,
          userId: 1,
          isRead: false,
          readAt: null,
        }),
      );
    await request(app.getHttpServer())
      .get('/notifications/unread-count')
      .auth(customer, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body).toEqual({ data: { unreadCount: 1 } }));
  });

  it.each(['get', 'patch', 'delete'] as const)(
    'returns 404 for another customer on %s',
    async (method) => {
      const path =
        method === 'patch' ? '/notifications/1/read' : '/notifications/1';
      await request(app.getHttpServer())
        [method](path)
        .auth(otherCustomer, { type: 'bearer' })
        .expect(404);
      await request(app.getHttpServer())
        [method](path)
        .auth(admin, { type: 'bearer' })
        .expect(404);
      expect(rows.find((row) => row.id === 1)).toMatchObject({ isRead: false });
    },
  );

  it('marks one notification read without changing its original readAt', async () => {
    const first = await request(app.getHttpServer())
      .patch('/notifications/1/read')
      .auth(customer, { type: 'bearer' })
      .expect(200);
    expect(first.body.data).toMatchObject({ id: 1, isRead: true });
    expect(first.body.data.readAt).toBeTruthy();
    const again = await request(app.getHttpServer())
      .patch('/notifications/1/read')
      .auth(customer, { type: 'bearer' })
      .expect(200);
    expect(again.body.data.readAt).toBe(first.body.data.readAt);
  });

  it('marks all read and deletes only read records for the caller', async () => {
    await request(app.getHttpServer())
      .patch('/notifications/read-all')
      .auth(customer, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toEqual({ data: { updatedCount: 1 } }),
      );
    expect(rows.find((row) => row.id === 3)?.isRead).toBe(false);
    await request(app.getHttpServer())
      .delete('/notifications/read')
      .auth(customer, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toEqual({ data: { deletedCount: 2 } }),
      );
    expect(rows.map((row) => row.id)).toEqual([3, 4]);
  });

  it('deletes one own notification and returns 404 for a missing ID', async () => {
    await request(app.getHttpServer())
      .delete('/notifications/1')
      .auth(customer, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body).toEqual({ data: { deleted: true } }));
    await request(app.getHttpServer())
      .get('/notifications/1')
      .auth(customer, { type: 'bearer' })
      .expect(404);
  });

  it.each([
    { page: 0 },
    { limit: 101 },
    { type: 'UNKNOWN' },
    { isRead: 'invalid' },
    { userId: 2 },
    { order: 'invalid' },
  ])('rejects invalid query %o', async (query) => {
    await request(app.getHttpServer())
      .get('/notifications')
      .auth(customer, { type: 'bearer' })
      .query(query)
      .expect(400);
  });

  it('does not use a client-supplied recipient in a request body', async () => {
    await request(app.getHttpServer())
      .patch('/notifications/3/read')
      .auth(customer, { type: 'bearer' })
      .send({ userId: 2 })
      .expect(404);
    expect(rows.find((row) => row.id === 3)?.isRead).toBe(false);
  });

  it('documents all notification routes with bearer authentication', () => {
    const document = createSwaggerDocument(app);
    const paths = document.paths;
    expect(document.security).toEqual([{ bearer: [] }]);
    expect(paths['/notifications']?.get?.security).toBeUndefined();
    for (const path of [
      '/notifications/unread-count',
      '/notifications/{id}',
      '/notifications/{id}/read',
      '/notifications/read-all',
      '/notifications/read',
    ]) {
      expect(paths[path]).toBeDefined();
    }
  });
});
