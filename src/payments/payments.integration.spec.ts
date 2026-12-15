import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { createSwaggerDocument } from '../common/swagger/swagger.config.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PaymentsService } from './payments.service.js';

describe('Payments API', () => {
  let app: INestApplication;
  let customerToken: string;
  let adminToken: string;
  const payments = { create: vi.fn(), findOne: vi.fn() };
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
  const result = {
    data: {
      id: 8,
      orderId: 4,
      amount: new Prisma.Decimal('25.50'),
      status: 'PENDING',
      method: 'CASH_ON_DELIVERY',
      transactionReference: null,
      createdAt: new Date('2026-01-01T12:00:00Z'),
      updatedAt: new Date('2026-01-01T12:00:00Z'),
    },
  };

  beforeAll(async () => {
    vi.stubEnv('JWT_SECRET', 'payments-integration-test-secret');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(PaymentsService)
      .useValue(payments)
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
    customerToken = await jwt.signAsync(
      { sub: 1, email: 'test@example.com', role: 'CUSTOMER' },
      { secret: process.env.JWT_SECRET },
    );
    adminToken = await jwt.signAsync(
      { sub: 2, email: 'test@example.com', role: 'ADMIN' },
      { secret: process.env.JWT_SECRET },
    );
  });

  beforeEach(() => {
    payments.create.mockReset().mockResolvedValue(result);
    payments.findOne.mockReset().mockResolvedValue(result);
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it('lets a customer create a payment using the authenticated ID', async () => {
    const response = await request(app.getHttpServer())
      .post('/payments')
      .auth(customerToken, { type: 'bearer' })
      .send({ orderId: 4, method: 'CASH_ON_DELIVERY' })
      .expect(201);
    expect(payments.create).toHaveBeenCalledWith(1, {
      orderId: 4,
      method: 'CASH_ON_DELIVERY',
    });
    expect(response.body.data).toMatchObject({
      amount: '25.5',
      status: 'PENDING',
      transactionReference: null,
    });
  });

  it('requires an authenticated customer for initiation', async () => {
    const body = { orderId: 4, method: 'CARD' };
    await request(app.getHttpServer()).post('/payments').send(body).expect(401);
    await request(app.getHttpServer())
      .post('/payments')
      .auth(adminToken, { type: 'bearer' })
      .send(body)
      .expect(403);
    expect(payments.create).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { orderId: 0, method: 'CARD' },
    { orderId: 1, method: 'INVALID' },
    { orderId: 1, method: 'CARD', amount: 0 },
    { orderId: 1, method: 'CARD', status: 'SUCCEEDED' },
    { orderId: 1, method: 'CARD', cardNumber: '1234' },
  ])('rejects invalid or untrusted payment input %#', async (body) => {
    await request(app.getHttpServer())
      .post('/payments')
      .auth(customerToken, { type: 'bearer' })
      .send(body)
      .expect(400);
    expect(payments.create).not.toHaveBeenCalled();
  });

  it('allows authenticated users to request payment details with their identity', async () => {
    await request(app.getHttpServer()).get('/payments/8').expect(401);
    for (const [token, userId, role] of [
      [customerToken, 1, 'CUSTOMER'],
      [adminToken, 2, 'ADMIN'],
    ] as const) {
      await request(app.getHttpServer())
        .get('/payments/8')
        .auth(token, { type: 'bearer' })
        .expect(200);
      expect(payments.findOne).toHaveBeenCalledWith(8, userId, role);
    }
    await request(app.getHttpServer())
      .get('/payments/0')
      .auth(adminToken, { type: 'bearer' })
      .expect(400);
  });

  it('documents payment endpoints and their authorization', () => {
    const document = createSwaggerDocument(app);
    const create = document.paths['/payments']?.post;
    const get = document.paths['/payments/{id}']?.get;
    expect(document.security).toEqual([{ bearer: [] }]);
    expect(create?.description).toContain('Required role: CUSTOMER');
    expect(create?.requestBody).toBeDefined();
    for (const code of ['201', '400', '401', '403', '404', '409', '503'])
      expect(create?.responses[code]).toBeDefined();
    for (const code of ['200', '400', '401', '403', '404'])
      expect(get?.responses[code]).toBeDefined();
  });
});
