import { EventEmitterModule } from '@nestjs/event-emitter';
import { Test, type TestingModule } from '@nestjs/testing';
import { Prisma } from '../generated/prisma/client.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { PAYMENT_PROVIDER } from '../payments/payment-provider.js';
import { PaymentsService } from '../payments/payments.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationsService } from './notifications.service.js';
import { NOTIFICATION_EVENTS } from './events/notification.events.js';
import { EventEmitter2 } from '@nestjs/event-emitter';

type Created = {
  id: number;
  userId: number;
  type: string;
  title: string;
  message: string;
  data?: {
    eventKey?: string;
    orderId?: number;
    paymentId?: number;
    productId?: number;
  };
};

describe('Business notifications integration', () => {
  let module: TestingModule;
  let orders: OrdersService;
  let payments: PaymentsService;
  let notifications: NotificationsService;
  let inventory: InventoryService;
  let emitter: EventEmitter2;
  let created: Created[];
  let deliveries: Set<string>;
  let status:
    | 'PENDING'
    | 'CONFIRMED'
    | 'PROCESSING'
    | 'SHIPPED'
    | 'DELIVERED'
    | 'CANCELLED';
  const provider = { process: vi.fn() };
  const tx = {
    $queryRaw: vi.fn(),
    product: { findUniqueOrThrow: vi.fn() },
    order: {
      create: vi.fn(),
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
    payment: {
      findUnique: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    notificationDelivery: {
      createMany: vi.fn(
        ({ data }: { data: { userId: number; eventKey: string }[] }) => {
          const key = `${data[0].userId}:${data[0].eventKey}`;
          if (deliveries.has(key)) return { count: 0 };
          deliveries.add(key);
          return { count: 1 };
        },
      ),
      createManyAndReturn: vi.fn(
        ({ data }: { data: { userId: number; eventKey: string }[] }) =>
          data.filter(({ userId, eventKey }) => {
            const key = `${userId}:${eventKey}`;
            if (deliveries.has(key)) return false;
            deliveries.add(key);
            return true;
          }),
      ),
    },
    notification: {
      findFirst: vi.fn(
        ({ where }: { where: { userId: number; data?: { equals: string } } }) =>
          created.find(
            (row) =>
              row.userId === where.userId &&
              row.data?.eventKey === where.data?.equals,
          ) ?? null,
      ),
      create: vi.fn(({ data }: { data: Omit<Created, 'id'> }) => {
        const row = { ...data, id: created.length + 1 };
        created.push(row);
        return row;
      }),
      createMany: vi.fn(({ data }: { data: Omit<Created, 'id'>[] }) => {
        for (const row of data)
          created.push({ ...row, id: created.length + 1 });
        return { count: data.length };
      }),
    },
  };
  const prisma = {
    $transaction: vi.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
    user: {
      findUnique: vi.fn(({ where }: { where: { id: number } }) => ({
        id: where.id,
      })),
      findMany: vi.fn(
        ({ where }: { where: { role?: string; id?: { in: number[] } } }) =>
          where.role
            ? [{ id: 20 }]
            : (where.id?.in ?? []).map((id) => ({ id })),
      ),
    },
    notification: tx.notification,
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot()],
      providers: [
        NotificationsService,
        OrdersService,
        PaymentsService,
        InventoryService,
        { provide: PrismaService, useValue: prisma },
        { provide: PAYMENT_PROVIDER, useValue: provider },
      ],
    }).compile();
    await module.init();
    orders = module.get(OrdersService);
    payments = module.get(PaymentsService);
    notifications = module.get(NotificationsService);
    inventory = module.get(InventoryService);
    emitter = module.get(EventEmitter2);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    created = [];
    deliveries = new Set();
    status = 'PENDING';
    tx.product.findUniqueOrThrow.mockResolvedValue({
      price: new Prisma.Decimal(10),
      isActive: true,
      deletedAt: null,
    });
    tx.order.create.mockResolvedValue({ id: 7, userId: 10, status: 'PENDING' });
    tx.order.findUnique.mockImplementation(() => ({
      userId: 10,
      status,
      items: [],
      totalAmount: new Prisma.Decimal(10),
    }));
    tx.order.updateMany.mockImplementation(
      ({ data }: { data: { status: typeof status } }) => {
        status = data.status;
        return { count: 1 };
      },
    );
    tx.order.findUniqueOrThrow.mockImplementation(() => ({
      id: 7,
      userId: 10,
      status,
    }));
    tx.payment.findUnique.mockResolvedValue(null);
    tx.payment.create.mockResolvedValue({
      id: 8,
      orderId: 7,
      amount: new Prisma.Decimal(10),
      status: 'PENDING',
    });
    tx.payment.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(inventory, 'reserveForOrder').mockResolvedValue([]);
    vi.spyOn(inventory, 'deductForOrder').mockResolvedValue([]);
    vi.spyOn(inventory, 'releaseForOrder').mockResolvedValue(1);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => module.close());

  it('creates owner notifications after order creation and fulfillment, not for the admin', async () => {
    await orders.create(10, { items: [{ productId: 1, quantity: 1 }] });
    for (const next of [
      'CONFIRMED',
      'PROCESSING',
      'SHIPPED',
      'DELIVERED',
    ] as const) {
      await orders.updateStatus(7, next, 20);
    }
    expect(created.map((item) => item.type)).toEqual([
      'ORDER_CREATED',
      'ORDER_CONFIRMED',
      'ORDER_SHIPPED',
      'ORDER_DELIVERED',
    ]);
    expect(
      created.every((item) => item.userId === 10 && item.data?.orderId === 7),
    ).toBe(true);
    expect(created[0]).toMatchObject({
      title: 'Order Pending',
      message: 'Order #7 is pending.',
      data: { eventKey: 'order:7:PENDING' },
    });
  });

  it('notifies the owner on cancellation, but not on an invalid transition', async () => {
    await orders.cancelOrder(7, 20, 'ADMIN');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      userId: 10,
      type: 'ORDER_CANCELLED',
      data: { eventKey: 'order:7:CANCELLED' },
    });
    await expect(orders.updateStatus(7, 'CONFIRMED', 20)).rejects.toThrow();
    expect(created).toHaveLength(1);
  });

  it('emits nothing when the order transaction fails', async () => {
    vi.spyOn(inventory, 'reserveForOrder').mockRejectedValue(
      new Error('reservation failed'),
    );
    await expect(
      orders.create(10, { items: [{ productId: 1, quantity: 1 }] }),
    ).rejects.toThrow('reservation failed');
    expect(created).toEqual([]);
  });

  it.each(['SUCCEEDED', 'FAILED'] as const)(
    'notifies the payment owner on %s',
    async (outcome) => {
      provider.process.mockResolvedValue(outcome);
      tx.payment.findUniqueOrThrow.mockResolvedValue({
        id: 8,
        orderId: 7,
        status: outcome,
      });
      await payments.create(10, { orderId: 7, method: 'CARD' });
      expect(created).toEqual([
        expect.objectContaining({
          userId: 10,
          type: `PAYMENT_${outcome}`,
          data: {
            paymentId: 8,
            orderId: 7,
            status: outcome,
            eventKey: `payment:8:${outcome}`,
          },
        }),
      ]);
    },
  );

  it('does not notify on failed payment transactions', async () => {
    provider.process.mockRejectedValue(new Error('provider failed'));
    await expect(
      payments.create(10, { orderId: 7, method: 'CARD' }),
    ).rejects.toThrow('provider failed');
    expect(created).toEqual([]);
  });

  it('deduplicates a repeated order event', async () => {
    const event = { orderId: 7, userId: 10, status: 'CONFIRMED' as const };
    await Promise.all([
      emitter.emitAsync(NOTIFICATION_EVENTS.ORDER_STATUS_CHANGED, event),
      emitter.emitAsync(NOTIFICATION_EVENTS.ORDER_STATUS_CHANGED, event),
    ]);
    expect(created).toHaveLength(1);
    created = [];
    await emitter.emitAsync(NOTIFICATION_EVENTS.ORDER_STATUS_CHANGED, event);
    expect(created).toHaveLength(0);
  });

  it('alerts admins again after stock recovers and falls low on a new transition', async () => {
    const low = {
      productId: 9,
      movementId: 1,
      beforeIsLowStock: false,
      afterIsLowStock: true,
      availableQuantity: 4,
      lowStockThreshold: 5,
    };
    await inventory.emitLowStockTransitions([low]);
    await inventory.emitLowStockTransitions([low]);
    await inventory.emitLowStockTransitions([
      { ...low, beforeIsLowStock: true },
    ]);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      userId: 20,
      type: 'LOW_STOCK',
      data: { productId: 9 },
    });
    await inventory.emitLowStockTransitions([
      { ...low, beforeIsLowStock: true, afterIsLowStock: false },
    ]);
    await inventory.emitLowStockTransitions([{ ...low, movementId: 2 }]);
    expect(created).toHaveLength(2);
  });

  it('does not fail an order after a notification write error', async () => {
    vi.spyOn(notifications, 'createNotification').mockRejectedValue(
      new Error('database unavailable'),
    );
    await expect(
      orders.create(10, { items: [{ productId: 1, quantity: 1 }] }),
    ).resolves.toMatchObject({ data: { id: 7 } });
  });
});
