import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MockPaymentProvider } from './mock-payment.provider.js';
import { PAYMENT_PROVIDER } from './payment-provider.js';
import { PaymentsService } from './payments.service.js';

describe('PaymentsService', () => {
  const payment = {
    id: 8,
    orderId: 4,
    amount: new Prisma.Decimal('25.50'),
    status: 'PENDING',
    method: 'CASH_ON_DELIVERY',
    transactionReference: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const tx = {
    $queryRaw: vi.fn(),
    order: { findUnique: vi.fn() },
    payment: {
      findUnique: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
  };
  const prisma = {
    $transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) =>
      callback(tx),
    ),
    payment: { findUnique: vi.fn() },
  };
  const provider = { process: vi.fn() };
  let service: PaymentsService;

  beforeEach(async () => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(async (callback) => callback(tx));
    tx.order.findUnique.mockResolvedValue({
      userId: 3,
      status: 'PENDING',
      totalAmount: new Prisma.Decimal('25.50'),
    });
    tx.payment.findUnique.mockResolvedValue(null);
    tx.payment.create.mockResolvedValue(payment);
    tx.payment.updateMany.mockResolvedValue({ count: 1 });
    const module = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: PAYMENT_PROVIDER, useValue: provider },
      ],
    }).compile();
    service = module.get(PaymentsService);
  });

  it('creates a pending COD payment using the order amount without processing it', async () => {
    expect(
      await service.create(3, { orderId: 4, method: 'CASH_ON_DELIVERY' }),
    ).toEqual({ data: payment });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          orderId: 4,
          amount: new Prisma.Decimal('25.50'),
          method: 'CASH_ON_DELIVERY',
          status: 'PENDING',
        },
      }),
    );
    expect(provider.process).not.toHaveBeenCalled();
  });

  it.each(['SUCCEEDED', 'FAILED'] as const)(
    'persists the simulated card outcome %s',
    async (result) => {
      const card = { ...payment, method: 'CARD' };
      tx.payment.create.mockResolvedValue(card);
      tx.payment.findUniqueOrThrow.mockResolvedValue({
        ...card,
        status: result,
      });
      provider.process.mockResolvedValue(result);
      expect(
        (await service.create(3, { orderId: 4, method: 'CARD' })).data.status,
      ).toBe(result);
      expect(provider.process).toHaveBeenCalledWith({
        id: 8,
        orderId: 4,
        amount: payment.amount,
      });
      expect(tx.payment.updateMany).toHaveBeenCalledWith({
        where: { id: 8, status: 'PENDING' },
        data: { status: result },
      });
    },
  );

  it('allows confirmed orders', async () => {
    tx.order.findUnique.mockResolvedValue({
      userId: 3,
      status: 'CONFIRMED',
      totalAmount: payment.amount,
    });
    await expect(
      service.create(3, { orderId: 4, method: 'CASH_ON_DELIVERY' }),
    ).resolves.toEqual({ data: payment });
  });

  it('rejects missing and other customers orders', async () => {
    tx.order.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      userId: 9,
      status: 'PENDING',
      totalAmount: payment.amount,
    });
    await expect(
      service.create(3, { orderId: 4, method: 'CARD' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.create(3, { orderId: 4, method: 'CARD' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it.each(['PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'])(
    'rejects %s orders',
    async (status) => {
      tx.order.findUnique.mockResolvedValue({
        userId: 3,
        status,
        totalAmount: payment.amount,
      });
      await expect(
        service.create(3, { orderId: 4, method: 'CASH_ON_DELIVERY' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.payment.create).not.toHaveBeenCalled();
    },
  );

  it('rejects duplicate payment without invoking the provider', async () => {
    tx.payment.findUnique.mockResolvedValue({ id: 8 });
    await expect(
      service.create(3, { orderId: 4, method: 'CARD' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(provider.process).not.toHaveBeenCalled();
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it('rejects a provider result if payment was already processed', async () => {
    provider.process.mockResolvedValue('SUCCEEDED');
    tx.payment.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.create(3, { orderId: 4, method: 'CARD' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.payment.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('propagates provider failures instead of returning a payment', async () => {
    provider.process.mockRejectedValue(
      new ServiceUnavailableException('disabled'),
    );
    await expect(
      service.create(3, { orderId: 4, method: 'CARD' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(tx.payment.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    [3, 'CUSTOMER'],
    [9, 'ADMIN'],
  ] as const)('allows owner and admin to view a payment', async (id, role) => {
    prisma.payment.findUnique.mockResolvedValue({
      ...payment,
      order: { userId: 3 },
    });
    expect(await service.findOne(8, id, role)).toEqual({ data: payment });
    expect(prisma.payment.findUnique).toHaveBeenCalledWith({
      where: { id: 8 },
      select: {
        id: true,
        orderId: true,
        amount: true,
        status: true,
        method: true,
        transactionReference: true,
        createdAt: true,
        updatedAt: true,
        order: { select: { userId: true } },
      },
    });
  });

  it('forbids other customers and handles missing payments', async () => {
    prisma.payment.findUnique
      .mockResolvedValueOnce({ ...payment, order: { userId: 3 } })
      .mockResolvedValueOnce(null);
    await expect(service.findOne(8, 9, 'CUSTOMER')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.findOne(999, 9, 'ADMIN')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('MockPaymentProvider', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['SUCCEEDED', 'FAILED'] as const)(
    'returns configured development result %s',
    async (result) => {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv('MOCK_PAYMENT_ENABLED', 'true');
      vi.stubEnv('MOCK_PAYMENT_RESULT', result);
      await expect(new MockPaymentProvider().process()).resolves.toBe(result);
    },
  );

  it.each([
    ['production', 'true', 'SUCCEEDED'],
    ['development', 'false', 'SUCCEEDED'],
    ['development', 'true', 'invalid'],
    ['', 'true', 'SUCCEEDED'],
  ])(
    'refuses disabled or unsafe configuration',
    async (env, enabled, result) => {
      vi.stubEnv('NODE_ENV', env);
      vi.stubEnv('MOCK_PAYMENT_ENABLED', enabled);
      vi.stubEnv('MOCK_PAYMENT_RESULT', result);
      await expect(new MockPaymentProvider().process()).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    },
  );
});
