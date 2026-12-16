import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ShipmentStatus, OrderStatus } from '../generated/prisma/enums.js';
import { OrdersService } from '../orders/orders.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ShippingService } from './shipping.service.js';

describe('ShippingService', () => {
  const tx = {
    $queryRaw: vi.fn(),
    order: { findUnique: vi.fn() },
    shipment: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
    },
    shipmentStatusHistory: { create: vi.fn() },
  };
  const prisma = {
    order: { findUnique: vi.fn() },
    shipment: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    shipmentStatusHistory: { findMany: vi.fn() },
    $transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const orders = {
    updateStatusInTransaction: vi.fn(),
    cancelOrderInTransaction: vi.fn(),
    publishStatusChange: vi.fn(),
  };
  const emitter = { emitAsync: vi.fn() };
  let service: ShippingService;

  beforeEach(async () => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(async (callback) => callback(tx));
    tx.shipment.findUnique.mockResolvedValue({
      id: 3,
      orderId: 8,
      trackingNumber: 'SHP-0123456789ABCDEF',
      carrier: 'DHL',
      status: ShipmentStatus.PENDING,
      shippingAddress: {},
      estimatedDeliveryAt: null,
      shippedAt: null,
      deliveredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      order: { id: 8, userId: 42, status: OrderStatus.PROCESSING },
    });
    prisma.shipment.findUnique.mockResolvedValue({ orderId: 8 });
    const module = await Test.createTestingModule({
      providers: [
        ShippingService,
        { provide: PrismaService, useValue: prisma },
        { provide: OrdersService, useValue: orders },
        { provide: EventEmitter2, useValue: emitter },
      ],
    }).compile();
    service = module.get(ShippingService);
  });

  it('generates a server-side tracking number', () => {
    const tracking = service.generateTrackingNumber();
    expect(tracking).toMatch(/^SHP-[A-Z0-9]{18}$/);
  });

  it('rejects missing, cancelled, and duplicate shipment orders', async () => {
    tx.order.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.create({ orderId: 8, carrier: 'DHL', shippingAddress: {
        fullName: 'A', phone: '1', address: 'S', city: 'C', postalCode: '1', country: 'T',
      } }, 99),
    ).rejects.toBeInstanceOf(NotFoundException);

    tx.order.findUnique.mockResolvedValueOnce({
      id: 8,
      userId: 42,
      status: OrderStatus.CANCELLED,
      shipment: null,
    });
    await expect(
      service.create({ orderId: 8, carrier: 'DHL', shippingAddress: {
        fullName: 'A', phone: '1', address: 'S', city: 'C', postalCode: '1', country: 'T',
      } }, 99),
    ).rejects.toBeInstanceOf(BadRequestException);

    tx.order.findUnique.mockResolvedValueOnce({
      id: 8,
      userId: 42,
      status: OrderStatus.PROCESSING,
      shipment: { id: 3 },
    });
    await expect(
      service.create({ orderId: 8, carrier: 'DHL', shippingAddress: {
        fullName: 'A', phone: '1', address: 'S', city: 'C', postalCode: '1', country: 'T',
      } }, 99),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('creates shipment and initial history inside the locked-order transaction', async () => {
    tx.order.findUnique.mockResolvedValue({
      id: 8,
      userId: 42,
      status: OrderStatus.PROCESSING,
      shipment: null,
    });
    const created = {
      id: 3,
      orderId: 8,
      trackingNumber: 'SHP-0123456789ABCDEF',
      carrier: 'DHL',
      status: ShipmentStatus.PENDING,
      shippingAddress: {},
      estimatedDeliveryAt: null,
      shippedAt: null,
      deliveredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      history: [{ id: 17 }],
    };
    tx.shipment.create.mockResolvedValue(created);

    await service.create({
      orderId: 8,
      carrier: 'DHL',
      shippingAddress: {
        fullName: 'Customer',
        phone: '1',
        address: 'Street',
        city: 'City',
        postalCode: '1',
        country: 'Country',
      },
    }, 99);

    expect(tx.order.findUnique).toHaveBeenCalled();
    expect(tx.shipment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orderId: 8,
          history: {
            create: {
              previousStatus: null,
              newStatus: ShipmentStatus.PENDING,
              changedBy: 99,
            },
          },
        }),
      }),
    );
    expect(emitter.emitAsync).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        userId: 42,
        historyId: 17,
        status: ShipmentStatus.PENDING,
      }),
    );
  });

  it('rejects invalid and duplicate status transitions', async () => {
    tx.shipment.findUnique.mockResolvedValue({
      id: 3,
      orderId: 8,
      trackingNumber: 'SHP-0123456789ABCDEF',
      carrier: 'DHL',
      status: ShipmentStatus.PENDING,
      shippingAddress: {},
      estimatedDeliveryAt: null,
      shippedAt: null,
      deliveredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      order: { id: 8, userId: 42, status: OrderStatus.PROCESSING },
    });
    await expect(
      service.updateStatus(3, { status: ShipmentStatus.PENDING }, 99),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updateStatus(3, { status: ShipmentStatus.SHIPPED }, 99),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a shipment transition incompatible with its order', async () => {
    tx.shipment.findUnique.mockResolvedValue({
      id: 3,
      orderId: 8,
      trackingNumber: 'SHP-0123456789ABCDEF',
      carrier: 'DHL',
      status: ShipmentStatus.PENDING,
      shippingAddress: {},
      estimatedDeliveryAt: null,
      shippedAt: null,
      deliveredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      order: { id: 8, userId: 42, status: OrderStatus.CANCELLED },
    });

    await expect(
      service.updateStatus(
        3,
        { status: ShipmentStatus.READY_FOR_SHIPMENT },
        99,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.shipment.update).not.toHaveBeenCalled();
    expect(tx.shipmentStatusHistory.create).not.toHaveBeenCalled();
  });

  it('routes shipment cancellation through order cancellation logic', async () => {
    tx.shipment.findUnique.mockResolvedValue({
      id: 3,
      orderId: 8,
      trackingNumber: 'SHP-0123456789ABCDEF',
      carrier: 'DHL',
      status: ShipmentStatus.PENDING,
      shippingAddress: {},
      estimatedDeliveryAt: null,
      shippedAt: null,
      deliveredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      order: { id: 8, userId: 42, status: OrderStatus.CONFIRMED },
    });
    orders.cancelOrderInTransaction.mockResolvedValue({
      data: { id: 8, userId: 42, status: OrderStatus.CANCELLED },
      lowStockTransitions: [],
      shipment: {
        id: 3,
        orderId: 8,
        trackingNumber: 'SHP-0123456789ABCDEF',
        historyId: 21,
      },
    });
    tx.shipment.findUniqueOrThrow.mockResolvedValue({
      id: 3,
      orderId: 8,
      trackingNumber: 'SHP-0123456789ABCDEF',
      carrier: 'DHL',
      status: ShipmentStatus.CANCELLED,
    });

    await service.updateStatus(
      3,
      { status: ShipmentStatus.CANCELLED, note: 'Order withdrawn' },
      99,
    );

    expect(orders.cancelOrderInTransaction).toHaveBeenCalledWith(
      tx,
      8,
      99,
      'ADMIN',
      'Order withdrawn',
    );
    expect(tx.shipment.update).not.toHaveBeenCalled();
    expect(emitter.emitAsync).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        historyId: 21,
        status: ShipmentStatus.CANCELLED,
      }),
    );
  });

  it('updates a valid status and creates exactly one history record', async () => {
    const shipment = {
      id: 3,
      orderId: 8,
      trackingNumber: 'SHP-0123456789ABCDEF',
      carrier: 'DHL',
      status: ShipmentStatus.PENDING,
      shippingAddress: {},
      estimatedDeliveryAt: null,
      shippedAt: null,
      deliveredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      order: { id: 8, userId: 42, status: OrderStatus.PROCESSING },
    };
    tx.shipment.findUnique.mockResolvedValue(shipment);
    tx.shipment.update.mockResolvedValue({ ...shipment, status: ShipmentStatus.READY_FOR_SHIPMENT });
    tx.shipmentStatusHistory.create.mockResolvedValue({ id: 1 });

    await service.updateStatus(
      3,
      { status: ShipmentStatus.READY_FOR_SHIPMENT, note: 'Packed' },
      99,
    );

    expect(tx.shipmentStatusHistory.create).toHaveBeenCalledTimes(1);
    expect(tx.shipmentStatusHistory.create).toHaveBeenCalledWith({
      data: {
        shipmentId: 3,
        previousStatus: ShipmentStatus.PENDING,
        newStatus: ShipmentStatus.READY_FOR_SHIPMENT,
        note: 'Packed',
        changedBy: 99,
      },
      select: { id: true },
    });
    expect(tx.$queryRaw).toHaveBeenCalled();
  });

  it('locks shipment information updates and rejects changes after dispatch', async () => {
    tx.shipment.findUnique.mockResolvedValue({
      id: 3,
      status: ShipmentStatus.PENDING,
    });
    tx.shipment.update.mockResolvedValue({
      id: 3,
      carrier: 'FedEx',
      status: ShipmentStatus.PENDING,
    });

    await service.update(3, { carrier: 'FedEx' });
    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 3, status: ShipmentStatus.PENDING },
      }),
    );

    tx.shipment.findUnique.mockResolvedValue({
      id: 3,
      status: ShipmentStatus.FAILED,
    });
    await expect(
      service.update(3, { carrier: 'DHL' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('uses existing order logic for dispatched and delivered shipments', async () => {
    const shipment = {
      id: 3,
      orderId: 8,
      trackingNumber: 'SHP-0123456789ABCDEF',
      carrier: 'DHL',
      status: ShipmentStatus.READY_FOR_SHIPMENT,
      shippingAddress: {},
      estimatedDeliveryAt: null,
      shippedAt: null,
      deliveredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      order: { id: 8, userId: 42, status: OrderStatus.PROCESSING },
    };
    tx.shipment.findUnique.mockResolvedValue(shipment);
    tx.shipment.update.mockResolvedValue({ ...shipment, status: ShipmentStatus.SHIPPED });
    tx.shipmentStatusHistory.create.mockResolvedValue({ id: 1 });
    orders.updateStatusInTransaction.mockResolvedValue({
      data: { id: 8, userId: 42, status: OrderStatus.SHIPPED },
      lowStockTransitions: [],
    });

    await service.updateStatus(3, { status: ShipmentStatus.SHIPPED }, 99);

    expect(orders.updateStatusInTransaction).toHaveBeenCalledWith(
      tx,
      8,
      OrderStatus.SHIPPED,
      99,
      true,
    );
    expect(orders.publishStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({ id: 8, userId: 42 }),
      OrderStatus.SHIPPED,
      [],
    );
  });
});
