import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ForbiddenException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { AppModule } from '../app.module.js';
import {
  OrderStatus,
  ShipmentStatus,
  StockMovementType,
  StockReservationStatus,
  UserRole,
} from '../generated/prisma/client.js';
import { OrdersService } from '../orders/orders.service.js';
import { PAYMENT_PROVIDER } from '../payments/payment-provider.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  assertIsolatedTestDatabaseConnection,
  getIsolatedTestDatabaseTarget,
} from '../common/testing/database-test-safety.js';
import { NOTIFICATION_EVENTS } from '../notifications/events/notification.events.js';
import { ShippingService } from './shipping.service.js';

const databaseUrl = process.env.SHIPPING_TEST_DATABASE_URL;
const databaseTarget = getIsolatedTestDatabaseTarget(
  databaseUrl,
  'SHIPPING_TEST_DATABASE_URL',
);

describe.skipIf(!databaseUrl)('Shipping PostgreSQL integration', () => {
  const schema = `shipping_test_${randomUUID().replaceAll('-', '')}`;
  let connection: Client;
  let prisma: PrismaClient;
  let module: TestingModule;
  let shipping: ShippingService;
  let orders: OrdersService;
  let eventEmitter: EventEmitter2;
  const paymentProvider = { process: vi.fn() };
  const address = {
    fullName: 'Test Customer',
    phone: '5550100',
    address: '1 Test Street',
    city: 'Test City',
    postalCode: '00000',
    country: 'Testland',
  };

  beforeAll(async () => {
    if (!databaseTarget)
      throw new Error('Shipping test database URL is required');
    vi.stubEnv('JWT_SECRET', 'shipping-database-test-secret');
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
        {
          connectionString: databaseTarget.connectionString,
          options: `-c search_path=${schema}`,
        },
        { schema },
      ),
    });
    const [context] = await prisma.$queryRaw<Array<{ schema: string }>>`
      SELECT current_schema() AS schema
    `;
    if (context?.schema !== schema) {
      throw new Error(
        'Refusing to run shipping tests outside the isolated schema',
      );
    }
    module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(PAYMENT_PROVIDER)
      .useValue(paymentProvider)
      .compile();
    await module.init();
    shipping = module.get(ShippingService);
    orders = module.get(OrdersService);
    eventEmitter = module.get(EventEmitter2);
  });

  beforeEach(async () => {
    if (!databaseTarget)
      throw new Error('Shipping test database URL is required');
    await assertIsolatedTestDatabaseConnection(
      connection,
      databaseTarget,
      schema,
    );
    paymentProvider.process.mockReset().mockResolvedValue('SUCCEEDED');
  });

  afterAll(async () => {
    await module?.close();
    await prisma?.$disconnect();
    await connection?.end();
    vi.unstubAllEnvs();
  });

  async function createFixture(
    orderStatus: 'CONFIRMED' | 'PROCESSING' = 'PROCESSING',
  ) {
    const suffix = randomUUID();
    const customer = await prisma.user.create({
      data: {
        email: `customer-${suffix}@example.test`,
        password: 'test',
        firstName: 'Test',
        lastName: 'Customer',
      },
    });
    const otherCustomer = await prisma.user.create({
      data: {
        email: `other-${suffix}@example.test`,
        password: 'test',
        firstName: 'Other',
        lastName: 'Customer',
      },
    });
    const admin = await prisma.user.create({
      data: {
        email: `admin-${suffix}@example.test`,
        password: 'test',
        firstName: 'Test',
        lastName: 'Admin',
        role: UserRole.ADMIN,
      },
    });
    const category = await prisma.category.create({
      data: { name: `category-${suffix}` },
    });
    const product = await prisma.product.create({
      data: {
        name: `product-${suffix}`,
        price: 10,
        stock: 10,
        categoryId: category.id,
        inventory: {
          create: { quantity: 10, reservedQuantity: 0, lowStockThreshold: 2 },
        },
      },
    });
    const result = await orders.create(customer.id, {
      items: [{ productId: product.id, quantity: 2 }],
    });
    await orders.updateStatus(result.data.id, OrderStatus.CONFIRMED, admin.id);
    if (orderStatus === OrderStatus.PROCESSING) {
      await orders.updateStatus(
        result.data.id,
        OrderStatus.PROCESSING,
        admin.id,
      );
    }
    return {
      customer,
      otherCustomer,
      admin,
      product,
      orderId: result.data.id,
    };
  }

  async function createShipment(orderId: number, adminId: number) {
    return shipping.create(
      {
        orderId,
        carrier: 'DHL',
        shippingAddress: address,
      },
      adminId,
    );
  }

  it('creates eligible shipments atomically without changing inventory and exposes safe tracking', async () => {
    const { customer, otherCustomer, admin, product, orderId } =
      await createFixture();
    const before = await prisma.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    const movementCount = await prisma.stockMovement.count({
      where: { productId: product.id },
    });

    const created = await createShipment(orderId, admin.id);
    expect(created.data.status).toBe(ShipmentStatus.PENDING);
    expect(
      await prisma.shipmentStatusHistory.count({
        where: { shipmentId: created.data.id },
      }),
    ).toBe(1);
    expect(
      await prisma.inventory.findUniqueOrThrow({
        where: { productId: product.id },
      }),
    ).toMatchObject({
      quantity: before.quantity,
      reservedQuantity: before.reservedQuantity,
    });
    expect(
      await prisma.stockMovement.count({ where: { productId: product.id } }),
    ).toBe(movementCount);

    await expect(
      shipping.findForOrder(orderId, otherCustomer.id, UserRole.CUSTOMER),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      shipping.getHistory(
        created.data.id,
        otherCustomer.id,
        UserRole.CUSTOMER,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(
      (await shipping.findForOrder(orderId, customer.id, UserRole.CUSTOMER))
        .data.id,
    ).toBe(created.data.id);
    const tracking = await shipping.track(created.data.trackingNumber);
    expect(Object.keys(tracking.data).sort()).toEqual(
      [
        'trackingNumber',
        'carrier',
        'status',
        'estimatedDeliveryAt',
        'shippedAt',
        'deliveredAt',
      ].sort(),
    );
    expect(tracking.data).not.toHaveProperty('shippingAddress');
    expect(tracking.data).not.toHaveProperty('orderId');
    expect(tracking.data).not.toHaveProperty('userId');

    const notifications = await prisma.notification.findMany({
      where: { userId: customer.id, type: 'SHIPMENT_CREATED' },
    });
    expect(notifications).toHaveLength(1);
    const initialHistory = await prisma.shipmentStatusHistory.findFirstOrThrow({
      where: { shipmentId: created.data.id },
    });
    expect(notifications[0].data).toMatchObject({
      shipmentId: created.data.id,
      orderId,
      eventKey: `shipment:${created.data.id}:history:${initialHistory.id}`,
    });
    await eventEmitter.emitAsync(NOTIFICATION_EVENTS.SHIPMENT_STATUS_CHANGED, {
      shipmentId: created.data.id,
      historyId: initialHistory.id,
      orderId,
      userId: customer.id,
      status: ShipmentStatus.PENDING,
      trackingNumber: created.data.trackingNumber,
    });
    expect(
      await prisma.notification.count({
        where: { userId: customer.id, type: 'SHIPMENT_CREATED' },
      }),
    ).toBe(1);
    expect(
      await prisma.notification.count({
        where: { userId: admin.id, type: 'SHIPMENT_CREATED' },
      }),
    ).toBe(0);
  });

  it('rejects ineligible and duplicate shipments and produces unique tracking numbers', async () => {
    const ineligible = await createFixture();
    const pending = await orders.create(ineligible.customer.id, {
      items: [{ productId: ineligible.product.id, quantity: 1 }],
    });
    await expect(
      createShipment(pending.data.id, ineligible.admin.id),
    ).rejects.toThrow();

    const first = await createFixture();
    const firstShipment = await createShipment(first.orderId, first.admin.id);
    await expect(
      createShipment(first.orderId, first.admin.id),
    ).rejects.toThrow();
    const second = await createFixture();
    const secondShipment = await createShipment(
      second.orderId,
      second.admin.id,
    );
    expect(secondShipment.data.trackingNumber).not.toBe(
      firstShipment.data.trackingNumber,
    );
  });

  it('updates information only while permitted and records every valid lifecycle transition', async () => {
    const { customer, admin, product, orderId } = await createFixture();
    const { data: created } = await createShipment(orderId, admin.id);
    const changed = await shipping.update(created.id, {
      carrier: 'FedEx',
      estimatedDeliveryAt: '2026-12-20T12:00:00.000Z',
    });
    expect(changed.data.carrier).toBe('FedEx');

    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.READY_FOR_SHIPMENT },
      admin.id,
    );
    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.SHIPPED },
      admin.id,
    );
    await expect(
      shipping.update(created.id, { carrier: 'UPS' }),
    ).rejects.toThrow();
    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.IN_TRANSIT },
      admin.id,
    );
    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.OUT_FOR_DELIVERY },
      admin.id,
    );
    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.DELIVERED },
      admin.id,
    );

    const order = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
    });
    expect(order.status).toBe(OrderStatus.DELIVERED);
    expect(
      await prisma.shipmentStatusHistory.findMany({
        where: { shipmentId: created.id },
        orderBy: { id: 'asc' },
        select: { newStatus: true },
      }),
    ).toEqual([
      { newStatus: ShipmentStatus.PENDING },
      { newStatus: ShipmentStatus.READY_FOR_SHIPMENT },
      { newStatus: ShipmentStatus.SHIPPED },
      { newStatus: ShipmentStatus.IN_TRANSIT },
      { newStatus: ShipmentStatus.OUT_FOR_DELIVERY },
      { newStatus: ShipmentStatus.DELIVERED },
    ]);

    const reservation = await prisma.stockReservation.findUniqueOrThrow({
      where: {
        orderId_productId: { orderId, productId: product.id },
      },
    });
    expect(reservation.status).toBe(StockReservationStatus.DEDUCTED);
    expect(
      await prisma.stockMovement.count({
        where: { productId: product.id, type: StockMovementType.DEDUCTION },
      }),
    ).toBe(1);
    expect(
      await prisma.orderStatusHistory.count({
        where: { orderId, status: OrderStatus.SHIPPED },
      }),
    ).toBe(1);
    expect(
      await prisma.inventory.findUniqueOrThrow({
        where: { productId: product.id },
      }),
    ).toMatchObject({ quantity: 8, reservedQuantity: 0 });

    const deliveries = await prisma.notificationDelivery.findMany({
      where: { userId: customer.id },
      orderBy: { eventKey: 'asc' },
    });
    const shipmentKeys = deliveries
      .map((delivery) => delivery.eventKey)
      .filter((key) => key.startsWith(`shipment:${created.id}:history:`));
    expect(shipmentKeys).toHaveLength(5);
    expect(new Set(shipmentKeys).size).toBe(5);
  });

  it('supports FAILED and RETURNED transitions and rejects invalid transitions', async () => {
    const { admin, product, orderId } = await createFixture();
    const { data: created } = await createShipment(orderId, admin.id);
    await expect(
      shipping.updateStatus(
        created.id,
        { status: ShipmentStatus.DELIVERED },
        admin.id,
      ),
    ).rejects.toThrow();
    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.READY_FOR_SHIPMENT },
      admin.id,
    );
    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.SHIPPED },
      admin.id,
    );
    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.FAILED },
      admin.id,
    );
    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.RETURNED },
      admin.id,
    );
    await expect(
      shipping.updateStatus(
        created.id,
        { status: ShipmentStatus.IN_TRANSIT },
        admin.id,
      ),
    ).rejects.toThrow();

    expect(
      await prisma.stockMovement.count({
        where: { productId: product.id, type: StockMovementType.DEDUCTION },
      }),
    ).toBe(1);
    await expect(
      orders.cancelOrder(orderId, admin.id, UserRole.ADMIN),
    ).rejects.toThrow();
    expect(
      await prisma.shipmentStatusHistory.count({
        where: { shipmentId: created.id },
      }),
    ).toBe(5);
  });

  it('cancels eligible shipments and releases reservations atomically', async () => {
    const { admin, product, orderId } = await createFixture('CONFIRMED');
    const { data: created } = await createShipment(orderId, admin.id);
    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.CANCELLED, note: 'Order withdrawn' },
      admin.id,
    );

    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status,
    ).toBe(OrderStatus.CANCELLED);
    expect(
      (
        await prisma.shipment.findUniqueOrThrow({
          where: { id: created.id },
        })
      ).status,
    ).toBe(ShipmentStatus.CANCELLED);
    expect(
      (
        await prisma.stockReservation.findUniqueOrThrow({
          where: {
            orderId_productId: { orderId, productId: product.id },
          },
        })
      ).status,
    ).toBe(StockReservationStatus.RELEASED);
    expect(
      await prisma.inventory.findUniqueOrThrow({
        where: { productId: product.id },
      }),
    ).toMatchObject({ quantity: 10, reservedQuantity: 0 });
    await expect(
      orders.cancelOrder(orderId, admin.id, UserRole.ADMIN),
    ).rejects.toThrow();
  });

  it('blocks direct order shipment transitions and preserves legacy no-reservation deduction behavior', async () => {
    const fixture = await createFixture();
    await createShipment(fixture.orderId, fixture.admin.id);
    await expect(
      orders.updateStatus(
        fixture.orderId,
        OrderStatus.SHIPPED,
        fixture.admin.id,
      ),
    ).rejects.toThrow();

    const suffix = randomUUID();
    const customer = await prisma.user.create({
      data: {
        email: `legacy-${suffix}@example.test`,
        password: 'test',
        firstName: 'Legacy',
        lastName: 'Customer',
      },
    });
    const category = await prisma.category.create({
      data: { name: `legacy-category-${suffix}` },
    });
    const product = await prisma.product.create({
      data: {
        name: `legacy-product-${suffix}`,
        price: 10,
        stock: 8,
        categoryId: category.id,
        inventory: { create: { quantity: 8, reservedQuantity: 0 } },
      },
    });
    const legacyOrder = await prisma.order.create({
      data: {
        userId: customer.id,
        status: OrderStatus.PROCESSING,
        totalAmount: 20,
        items: {
          create: {
            productId: product.id,
            quantity: 2,
            unitPrice: 10,
            subtotal: 20,
          },
        },
      },
    });
    await orders.updateStatus(
      legacyOrder.id,
      OrderStatus.SHIPPED,
      fixture.admin.id,
    );
    expect(
      await prisma.inventory.findUniqueOrThrow({
        where: { productId: product.id },
      }),
    ).toMatchObject({ quantity: 8, reservedQuantity: 0 });
    expect(
      await prisma.stockMovement.count({
        where: { productId: product.id, type: StockMovementType.DEDUCTION },
      }),
    ).toBe(0);
  });

  it('serializes concurrent shipment creation for the same order', async () => {
    const { admin, orderId } = await createFixture();
    const results = await Promise.allSettled([
      createShipment(orderId, admin.id),
      createShipment(orderId, admin.id),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(await prisma.shipment.count({ where: { orderId } })).toBe(1);
    const shipment = await prisma.shipment.findUniqueOrThrow({
      where: { orderId },
    });
    expect(
      await prisma.shipmentStatusHistory.count({
        where: { shipmentId: shipment.id },
      }),
    ).toBe(1);
  });

  it('serializes shipment creation against order cancellation', async () => {
    const { admin, orderId } = await createFixture('CONFIRMED');
    const results = await Promise.allSettled([
      createShipment(orderId, admin.id),
      orders.cancelOrder(orderId, admin.id, UserRole.ADMIN),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled').length,
    ).toBeGreaterThan(0);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status,
    ).toBe(OrderStatus.CANCELLED);
    const shipment = await prisma.shipment.findUnique({
      where: { orderId },
    });
    if (shipment) expect(shipment.status).toBe(ShipmentStatus.CANCELLED);
  });

  it('serializes dispatch against cancellation and information updates', async () => {
    const cancellationFixture = await createFixture();
    const { data: cancellable } = await createShipment(
      cancellationFixture.orderId,
      cancellationFixture.admin.id,
    );
    await shipping.updateStatus(
      cancellable.id,
      { status: ShipmentStatus.READY_FOR_SHIPMENT },
      cancellationFixture.admin.id,
    );
    const cancellationRace = await Promise.allSettled([
      shipping.updateStatus(
        cancellable.id,
        { status: ShipmentStatus.SHIPPED },
        cancellationFixture.admin.id,
      ),
      orders.cancelOrder(
        cancellationFixture.orderId,
        cancellationFixture.admin.id,
        UserRole.ADMIN,
      ),
    ]);
    expect(cancellationRace[0].status).toBe('fulfilled');
    expect(cancellationRace[1].status).toBe('rejected');
    expect(
      (
        await prisma.order.findUniqueOrThrow({
          where: { id: cancellationFixture.orderId },
        })
      ).status,
    ).toBe(OrderStatus.SHIPPED);

    const updateFixture = await createFixture();
    const { data: updatable } = await createShipment(
      updateFixture.orderId,
      updateFixture.admin.id,
    );
    await shipping.updateStatus(
      updatable.id,
      { status: ShipmentStatus.READY_FOR_SHIPMENT },
      updateFixture.admin.id,
    );
    const updateRace = await Promise.allSettled([
      shipping.update(updatable.id, { carrier: 'FedEx' }),
      shipping.updateStatus(
        updatable.id,
        { status: ShipmentStatus.SHIPPED },
        updateFixture.admin.id,
      ),
    ]);
    expect(updateRace[1].status).toBe('fulfilled');
    if (updateRace[0].status === 'fulfilled') {
      expect(updateRace[0].value.data.carrier).toBe('FedEx');
    } else {
      expect(updateRace[0].reason).toBeTruthy();
    }
    expect(
      (
        await prisma.shipment.findUniqueOrThrow({
          where: { id: updatable.id },
        })
      ).status,
    ).toBe(ShipmentStatus.SHIPPED);
  });

  it('deducts stock and writes shipment history once for duplicate dispatch and delivery requests', async () => {
    const { admin, product, orderId } = await createFixture();
    const { data: created } = await createShipment(orderId, admin.id);
    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.READY_FOR_SHIPMENT },
      admin.id,
    );
    const dispatch = await Promise.allSettled([
      shipping.updateStatus(
        created.id,
        { status: ShipmentStatus.SHIPPED },
        admin.id,
      ),
      shipping.updateStatus(
        created.id,
        { status: ShipmentStatus.SHIPPED },
        admin.id,
      ),
    ]);
    expect(
      dispatch.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);

    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.IN_TRANSIT },
      admin.id,
    );
    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.OUT_FOR_DELIVERY },
      admin.id,
    );
    const delivery = await Promise.allSettled([
      shipping.updateStatus(
        created.id,
        { status: ShipmentStatus.DELIVERED },
        admin.id,
      ),
      shipping.updateStatus(
        created.id,
        { status: ShipmentStatus.DELIVERED },
        admin.id,
      ),
    ]);
    expect(
      delivery.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      await prisma.stockMovement.count({
        where: { productId: product.id, type: StockMovementType.DEDUCTION },
      }),
    ).toBe(1);
    expect(
      await prisma.shipmentStatusHistory.count({
        where: { shipmentId: created.id },
      }),
    ).toBe(6);
  });

  it('rolls back order, shipment, inventory, history, and notifications on a failed dispatch transaction', async () => {
    const { admin, customer, product, orderId } = await createFixture();
    const { data: created } = await createShipment(orderId, admin.id);
    await shipping.updateStatus(
      created.id,
      { status: ShipmentStatus.READY_FOR_SHIPMENT },
      admin.id,
    );
    const notificationCount = await prisma.notification.count({
      where: { userId: customer.id },
    });
    await expect(
      shipping.updateStatus(
        created.id,
        { status: ShipmentStatus.SHIPPED },
        2147483647,
      ),
    ).rejects.toThrow();

    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status,
    ).toBe(OrderStatus.PROCESSING);
    expect(
      (
        await prisma.shipment.findUniqueOrThrow({
          where: { id: created.id },
        })
      ).status,
    ).toBe(ShipmentStatus.READY_FOR_SHIPMENT);
    expect(
      (
        await prisma.stockReservation.findUniqueOrThrow({
          where: {
            orderId_productId: { orderId, productId: product.id },
          },
        })
      ).status,
    ).toBe(StockReservationStatus.RESERVED);
    expect(
      await prisma.inventory.findUniqueOrThrow({
        where: { productId: product.id },
      }),
    ).toMatchObject({ quantity: 10, reservedQuantity: 2 });
    expect(
      await prisma.shipmentStatusHistory.count({
        where: { shipmentId: created.id },
      }),
    ).toBe(2);
    expect(
      await prisma.notification.count({ where: { userId: customer.id } }),
    ).toBe(notificationCount);
  });
});
