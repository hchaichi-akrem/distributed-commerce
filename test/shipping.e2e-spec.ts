import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ShippingService } from '../src/shipping/shipping.service.js';

describe('Shipping authorization (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let customerToken: string;

  const users = new Map([
    [1, { id: 1, email: 'admin@example.test', role: 'ADMIN', isActive: true }],
    [
      2,
      {
        id: 2,
        email: 'customer@example.test',
        role: 'CUSTOMER',
        isActive: true,
      },
    ],
  ]);
  const prismaMock = {
    user: {
      findUnique: vi.fn(({ where }: { where: { id: number } }) =>
        users.get(where.id),
      ),
    },
  };
  const shippingMock = {
    create: vi.fn().mockResolvedValue({ data: { id: 1 } }),
    findAll: vi.fn().mockResolvedValue({ data: [], meta: {} }),
    findForOrder: vi.fn().mockResolvedValue({ data: { id: 1 } }),
    getHistory: vi.fn().mockResolvedValue({ data: [] }),
    findOne: vi.fn().mockResolvedValue({ data: { id: 1 } }),
    updateStatus: vi.fn().mockResolvedValue({ data: { id: 1 } }),
    update: vi.fn().mockResolvedValue({ data: { id: 1 } }),
    track: vi.fn().mockResolvedValue({
      data: {
        trackingNumber: 'SHP-0123456789ABCDEF12',
        carrier: 'DHL',
        status: 'IN_TRANSIT',
        estimatedDeliveryAt: null,
        shippedAt: null,
        deliveredAt: null,
      },
    }),
  };

  beforeAll(async () => {
    vi.stubEnv('JWT_SECRET', 'shipping-e2e-test-secret');
    const module: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .overrideProvider(ShippingService)
      .useValue(shippingMock)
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
    [adminToken, customerToken] = await Promise.all([
      jwt.signAsync(
        { sub: 1, email: 'admin@example.test', role: 'ADMIN' },
        { secret: process.env.JWT_SECRET },
      ),
      jwt.signAsync(
        { sub: 2, email: 'customer@example.test', role: 'CUSTOMER' },
        { secret: process.env.JWT_SECRET },
      ),
    ]);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    shippingMock.create.mockResolvedValue({ data: { id: 1 } });
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it('requires ADMIN for shipment creation and status changes', async () => {
    const createBody = {
      orderId: 7,
      carrier: 'DHL',
      shippingAddress: {
        fullName: 'Test Customer',
        phone: '5550100',
        address: '1 Test Street',
        city: 'Test City',
        postalCode: '00000',
        country: 'Testland',
      },
    };
    await request(app.getHttpServer())
      .post('/shipping')
      .auth(customerToken, { type: 'bearer' })
      .send(createBody)
      .expect(403);
    expect(shippingMock.create).not.toHaveBeenCalled();

    await request(app.getHttpServer())
      .post('/shipping')
      .auth(adminToken, { type: 'bearer' })
      .send(createBody)
      .expect(201);
    expect(shippingMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 7, carrier: 'DHL' }),
      1,
    );

    await request(app.getHttpServer())
      .patch('/shipping/1/status')
      .auth(customerToken, { type: 'bearer' })
      .send({ status: 'SHIPPED' })
      .expect(403);
    expect(shippingMock.updateStatus).not.toHaveBeenCalled();
  });

  it('rejects user ID injection and permits public tracking without sensitive fields', async () => {
    await request(app.getHttpServer())
      .post('/shipping')
      .auth(adminToken, { type: 'bearer' })
      .send({
        orderId: 7,
        userId: 2,
        carrier: 'DHL',
        shippingAddress: {
          fullName: 'Test Customer',
          phone: '5550100',
          address: '1 Test Street',
          city: 'Test City',
          postalCode: '00000',
          country: 'Testland',
        },
      })
      .expect(400);
    expect(shippingMock.create).not.toHaveBeenCalled();

    const response = await request(app.getHttpServer())
      .get('/shipping/track/SHP-0123456789ABCDEF12')
      .expect(200);
    expect(Object.keys(response.body.data).sort()).toEqual(
      [
        'trackingNumber',
        'carrier',
        'status',
        'estimatedDeliveryAt',
        'shippedAt',
        'deliveredAt',
      ].sort(),
    );
    expect(shippingMock.track).toHaveBeenCalledWith('SHP-0123456789ABCDEF12');
  });

  it('rejects null values for non-nullable shipment update fields', async () => {
    for (const body of [
      { carrier: null },
      { estimatedDeliveryAt: null },
      { shippingAddress: null },
    ]) {
      await request(app.getHttpServer())
        .patch('/shipping/1')
        .auth(adminToken, { type: 'bearer' })
        .send(body)
        .expect(400);
    }

    expect(shippingMock.update).not.toHaveBeenCalled();
  });
});
