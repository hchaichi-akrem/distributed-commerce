import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { OrderStatus, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OrdersService } from './orders.service.js';
import { QueryMyOrdersDto } from './dto/query-my-orders.dto.js';
import { QueryOrdersDto } from './dto/query-orders.dto.js';
import { InventoryService } from '../inventory/inventory.service.js';

describe('OrdersService', () => {
  const orderList = { findMany: vi.fn(), count: vi.fn() };
  const tx = {
    $queryRaw: vi.fn(),
    product: {
      updateMany: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    order: {
      ...orderList,
      create: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    orderStatusHistory: { create: vi.fn() },
    shipment: { findUnique: vi.fn().mockResolvedValue(null), updateMany: vi.fn() },
    shipmentStatusHistory: { create: vi.fn() },
    payment: { findUnique: vi.fn() },
  };
  const prisma = {
    order: { ...orderList, findUnique: vi.fn() },
    $transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  let service: OrdersService;
  const inventory = {
    reserveForOrder: vi.fn(),
    releaseForOrder: vi.fn(),
    restockLegacyCancelledOrder: vi.fn(),
    deductForOrder: vi.fn(),
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(async (callback) => callback(tx));
    tx.product.updateMany.mockResolvedValue({ count: 1 });
    tx.product.findUniqueOrThrow.mockImplementation(async ({ where }) => ({
      price: new Prisma.Decimal(where.id === 1 ? '0.1' : '0.2'),
    }));
    tx.order.create.mockImplementation(async ({ data }) => ({
      id: 8,
      ...data,
      items: data.items.create,
    }));
    inventory.reserveForOrder.mockImplementation(
      async (_tx, _orderId, items: { productId: number; quantity: number }[]) => {
        for (const item of [...items].sort((a, b) => a.productId - b.productId)) {
          const reserved = await tx.product.updateMany({
            where: {
              id: item.productId,
              isActive: true,
              deletedAt: null,
              stock: { gte: item.quantity },
            },
            data: { stock: { decrement: item.quantity } },
          });
          if (reserved.count !== 1) {
            const product = await tx.product.findUnique({
              where: { id: item.productId },
              select: { isActive: true, deletedAt: true },
            });
            if (!product || product.deletedAt) {
              throw new NotFoundException(`Product with ID ${item.productId} not found`);
            }
            if (!product.isActive) {
              throw new BadRequestException(`Product with ID ${item.productId} is inactive`);
            }
            throw new BadRequestException(`Insufficient stock for product with ID ${item.productId}`);
          }
        }
      },
    );
    inventory.releaseForOrder.mockImplementation(async (_tx, _orderId) => {
      const order = await tx.order.findUnique({
        where: { id: 8 },
        select: {
          userId: true,
          status: true,
          items: { select: { productId: true, quantity: true } },
        },
      });
      const items =
        order && typeof order === 'object' && 'items' in order
          ? (order as { items: { productId: number; quantity: number }[] }).items
          : [];
      for (const item of [...items].sort((a, b) => a.productId - b.productId)) {
        if (!Number.isInteger(item.quantity) || item.quantity < 1) {
          throw new ConflictException('Order contains an invalid quantity');
        }
        const restored = await tx.product.updateMany({
          where: { id: item.productId, stock: { gte: 0, lte: 2147483647 - item.quantity } },
          data: { stock: { increment: item.quantity } },
        });
        if (restored.count !== 1) {
          throw new ConflictException(
            `Cannot restore stock for product with ID ${item.productId}`,
          );
        }
      }
      return items.length;
    });
    const module = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: PrismaService, useValue: prisma },
        { provide: InventoryService, useValue: inventory },
      ],
    }).compile();
    service = module.get(OrdersService);
  });

  describe('updateStatus', () => {
    const allowed: Record<OrderStatus, readonly OrderStatus[]> = {
      PENDING: ['CONFIRMED', 'CANCELLED'],
      CONFIRMED: ['PROCESSING', 'CANCELLED'],
      PROCESSING: ['SHIPPED'],
      SHIPPED: ['DELIVERED'],
      DELIVERED: [],
      CANCELLED: [],
    };

    it.each(
      Object.values(OrderStatus).flatMap((current) =>
        Object.values(OrderStatus).map((next) => [current, next] as const),
      ),
    )('enforces transition %s to %s', async (current, next) => {
      tx.order.findUnique.mockResolvedValue({ status: current, items: [] });
      tx.order.updateMany.mockResolvedValue({ count: 1 });
      const updated = {
        id: 8,
        userId: 42,
        status: next,
        totalAmount: new Prisma.Decimal('20'),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      tx.order.findUniqueOrThrow.mockResolvedValue(updated);
      if (!allowed[current].includes(next)) {
        await expect(service.updateStatus(8, next, 99)).rejects.toBeInstanceOf(
          BadRequestException,
        );
        expect(tx.order.updateMany).not.toHaveBeenCalled();
        expect(tx.orderStatusHistory.create).not.toHaveBeenCalled();
        return;
      }
      expect(await service.updateStatus(8, next, 99)).toEqual({
        data: updated,
      });
      expect(tx.orderStatusHistory.create).toHaveBeenCalledWith({
        data: { orderId: 8, status: next, changedBy: 99 },
      });
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      });
      expect(tx.order.updateMany).toHaveBeenCalledWith({
        where: { id: 8, status: current },
        data: { status: next },
      });
      expect(tx.order.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: 8 },
        select: {
          id: true,
          userId: true,
          status: true,
          totalAmount: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      expect(tx.product.updateMany).not.toHaveBeenCalled();
    });

    it('returns 404 for a missing order', async () => {
      tx.order.findUnique.mockResolvedValue(null);
      await expect(
        service.updateStatus(999, OrderStatus.CONFIRMED, 99),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.order.updateMany).not.toHaveBeenCalled();
    });

    it('requires shipment transitions to use the Shipping workflow', async () => {
      tx.order.findUnique.mockResolvedValue({
        status: OrderStatus.PROCESSING,
        items: [],
      });
      tx.shipment.findUnique.mockResolvedValue({
        status: 'PENDING',
      });

      await expect(
        service.updateStatus(8, OrderStatus.SHIPPED, 99),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.order.updateMany).not.toHaveBeenCalled();
      expect(inventory.deductForOrder).not.toHaveBeenCalled();
    });

    it('propagates a history write failure rather than returning success', async () => {
      tx.order.findUnique.mockResolvedValue({ status: 'PENDING', items: [] });
      tx.order.updateMany.mockResolvedValue({ count: 1 });
      tx.orderStatusHistory.create.mockRejectedValue(
        new Error('history write failed'),
      );
      await expect(service.updateStatus(8, 'CONFIRMED', 99)).rejects.toThrow(
        'history write failed',
      );
      expect(tx.order.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('returns 409 to the loser when simultaneous updates read the same status', async () => {
      let releaseReads: () => void = () => undefined;
      const readsComplete = new Promise<void>((resolve) => {
        releaseReads = resolve;
      });
      let reads = 0;
      let status: OrderStatus = OrderStatus.PENDING;
      tx.order.findUnique.mockImplementation(async () => {
        reads++;
        if (reads === 2) releaseReads();
        await readsComplete;
        return { status: OrderStatus.PENDING, items: [] };
      });
      tx.order.updateMany.mockImplementation(({ where, data }) => {
        if (where.status !== status) return { count: 0 };
        status = data.status;
        return { count: 1 };
      });
      tx.order.findUniqueOrThrow.mockImplementation(() => ({ id: 8, status }));

      const results = await Promise.allSettled([
        service.updateStatus(8, OrderStatus.CONFIRMED, 99),
        service.updateStatus(8, OrderStatus.CANCELLED, 99),
      ]);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const failure = results.find((result) => result.status === 'rejected');
      expect(failure?.status === 'rejected' && failure.reason).toBeInstanceOf(
        ConflictException,
      );
      expect(tx.order.findUniqueOrThrow).toHaveBeenCalledTimes(1);
      expect(tx.orderStatusHistory.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('cancelOrder', () => {
    const items = [
      { productId: 7, quantity: 2 },
      { productId: 3, quantity: 4 },
    ];
    const updated = {
      id: 8,
      userId: 42,
      status: OrderStatus.CANCELLED,
      totalAmount: new Prisma.Decimal('20'),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    it('prevents cancellation of a successfully paid order through either endpoint', async () => {
      tx.order.findUnique.mockResolvedValue({
        userId: 42,
        status: 'PENDING',
        items,
      });
      tx.order.updateMany.mockResolvedValue({ count: 1 });
      tx.payment.findUnique.mockResolvedValue({ status: 'SUCCEEDED' });
      await expect(
        service.cancelOrder(8, 42, 'CUSTOMER'),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        service.updateStatus(8, 'CANCELLED', 99),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.product.updateMany).not.toHaveBeenCalled();
      expect(tx.orderStatusHistory.create).not.toHaveBeenCalled();
    });

    it.each([
      ['CUSTOMER' as const, 42, OrderStatus.PENDING],
      ['ADMIN' as const, 99, OrderStatus.PENDING],
      ['ADMIN' as const, 99, OrderStatus.CONFIRMED],
    ])(
      'restores stock when %s cancels an eligible order',
      async (role, userId, status) => {
        tx.order.findUnique.mockResolvedValue({ userId: 42, status, items });
        tx.order.updateMany.mockResolvedValue({ count: 1 });
        tx.order.findUniqueOrThrow.mockResolvedValue(updated);
        expect(await service.cancelOrder(8, userId, role)).toEqual({
          data: updated,
        });
        expect(tx.order.updateMany).toHaveBeenCalledWith({
          where: { id: 8, status },
          data: { status: 'CANCELLED' },
        });
        expect(tx.orderStatusHistory.create).toHaveBeenCalledWith({
          data: { orderId: 8, status: 'CANCELLED', changedBy: userId },
        });
        expect(tx.product.updateMany.mock.calls.map(([args]) => args)).toEqual([
          {
            where: { id: 3, stock: { gte: 0, lte: 2147483643 } },
            data: { stock: { increment: 4 } },
          },
          {
            where: { id: 7, stock: { gte: 0, lte: 2147483645 } },
            data: { stock: { increment: 2 } },
          },
        ]);
        expect(tx.order.findUniqueOrThrow).toHaveBeenCalledWith({
          where: { id: 8 },
          select: {
            id: true,
            userId: true,
            status: true,
            totalAmount: true,
            createdAt: true,
            updatedAt: true,
          },
        });
        expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        });
      },
    );

    it('forbids cancellation by another customer', async () => {
      tx.order.findUnique.mockResolvedValue({
        userId: 42,
        status: 'PENDING',
        items,
      });
      await expect(
        service.cancelOrder(8, 99, 'CUSTOMER'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.order.updateMany).not.toHaveBeenCalled();
      expect(tx.product.updateMany).not.toHaveBeenCalled();
      expect(tx.orderStatusHistory.create).not.toHaveBeenCalled();
    });

    it('cancels a pending shipment atomically with its order', async () => {
      tx.order.findUnique.mockResolvedValue({
        userId: 42,
        status: OrderStatus.CONFIRMED,
        items,
      });
      tx.order.updateMany.mockResolvedValue({ count: 1 });
      tx.order.findUniqueOrThrow.mockResolvedValue(updated);
      tx.shipment.findUnique.mockResolvedValue({
        id: 12,
        orderId: 8,
        trackingNumber: 'SHP-0123456789ABCDEF',
        status: 'READY_FOR_SHIPMENT',
      });
      tx.shipment.updateMany.mockResolvedValue({ count: 1 });
      tx.shipmentStatusHistory.create.mockResolvedValue({ id: 15 });

      await expect(service.cancelOrder(8, 99, 'ADMIN')).resolves.toEqual({
        data: updated,
      });
      expect(tx.shipment.updateMany).toHaveBeenCalledWith({
        where: { id: 12, status: 'READY_FOR_SHIPMENT' },
        data: { status: 'CANCELLED' },
      });
      expect(tx.shipmentStatusHistory.create).toHaveBeenCalledWith({
        data: {
          shipmentId: 12,
          previousStatus: 'READY_FOR_SHIPMENT',
          newStatus: 'CANCELLED',
          note: undefined,
          changedBy: 99,
        },
        select: { id: true },
      });
    });

    it('rejects order cancellation after shipment dispatch', async () => {
      tx.order.findUnique.mockResolvedValue({
        userId: 42,
        status: OrderStatus.CONFIRMED,
        items,
      });
      tx.shipment.findUnique.mockResolvedValue({
        id: 12,
        orderId: 8,
        trackingNumber: 'SHP-0123456789ABCDEF',
        status: 'SHIPPED',
      });

      await expect(
        service.cancelOrder(8, 99, 'ADMIN'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.order.updateMany).not.toHaveBeenCalled();
      expect(inventory.releaseForOrder).not.toHaveBeenCalled();
    });

    describe('findHistory', () => {
      const history = [
        {
          id: 1,
          orderId: 8,
          status: 'PENDING',
          changedBy: null,
          changedByUser: null,
          createdAt: new Date('2026-01-01T12:00:00Z'),
        },
        {
          id: 2,
          orderId: 8,
          status: 'CONFIRMED',
          changedBy: 99,
          changedByUser: { id: 99, firstName: 'Admin', lastName: 'User' },
          createdAt: new Date('2026-01-01T12:00:00Z'),
        },
      ];

      it.each([
        [42, 'CUSTOMER' as const],
        [99, 'ADMIN' as const],
      ])(
        'returns ordered safe history for owner or admin',
        async (userId, role) => {
          prisma.order.findUnique.mockResolvedValue({
            userId: 42,
            statusHistory: history,
          });
          expect(await service.findHistory(8, userId, role)).toEqual({
            data: history,
          });
          expect(prisma.order.findUnique).toHaveBeenCalledWith({
            where: { id: 8 },
            select: {
              userId: true,
              statusHistory: {
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                select: {
                  id: true,
                  orderId: true,
                  status: true,
                  changedBy: true,
                  createdAt: true,
                  changedByUser: {
                    select: { id: true, firstName: true, lastName: true },
                  },
                },
              },
            },
          });
        },
      );

      it('forbids another customer and returns 404 for a missing order', async () => {
        prisma.order.findUnique
          .mockResolvedValueOnce({ userId: 42, statusHistory: history })
          .mockResolvedValueOnce(null);
        await expect(
          service.findHistory(8, 77, 'CUSTOMER'),
        ).rejects.toBeInstanceOf(ForbiddenException);
        await expect(
          service.findHistory(999, 42, 'CUSTOMER'),
        ).rejects.toBeInstanceOf(NotFoundException);
      });
    });

    it.each([
      ['CUSTOMER', 'CONFIRMED'] as const,
      ...(['PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'] as const).flatMap(
        (status) =>
          [
            ['CUSTOMER' as const, status],
            ['ADMIN' as const, status],
          ] as const,
      ),
    ])('rejects %s cancellation of %s orders', async (role, status) => {
      tx.order.findUnique.mockResolvedValue({ userId: 42, status, items });
      await expect(service.cancelOrder(8, 42, role)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(tx.order.updateMany).not.toHaveBeenCalled();
      expect(tx.product.updateMany).not.toHaveBeenCalled();
      expect(tx.orderStatusHistory.create).not.toHaveBeenCalled();
    });

    it('returns 404 for a missing order', async () => {
      tx.order.findUnique.mockResolvedValue(null);
      await expect(
        service.cancelOrder(999, 42, 'CUSTOMER'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('does not restore stock if the conditional update loses a race', async () => {
      tx.order.findUnique.mockResolvedValue({
        userId: 42,
        status: 'PENDING',
        items,
      });
      tx.order.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.cancelOrder(8, 42, 'CUSTOMER'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.product.updateMany).not.toHaveBeenCalled();
    });

    it('rejects invalid quantities and stock overflow inside the transaction', async () => {
      tx.order.findUnique.mockResolvedValue({
        userId: 42,
        status: 'PENDING',
        items: [{ productId: 3, quantity: 0 }],
      });
      tx.order.updateMany.mockResolvedValue({ count: 1 });
      await expect(
        service.cancelOrder(8, 42, 'CUSTOMER'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.product.updateMany).not.toHaveBeenCalled();

      tx.order.findUnique.mockResolvedValue({
        userId: 42,
        status: 'PENDING',
        items,
      });
      tx.product.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.cancelOrder(8, 42, 'CUSTOMER'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.order.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(tx.orderStatusHistory.create).not.toHaveBeenCalled();
    });

    it('aborts the transaction when restoring a later item fails', async () => {
      let status: OrderStatus = 'PENDING';
      let stock = 0;
      prisma.$transaction.mockImplementation(async (callback) => {
        const previousStatus = status;
        const previousStock = stock;
        try {
          return await callback(tx);
        } catch (error) {
          status = previousStatus;
          stock = previousStock;
          throw error;
        }
      });
      tx.order.findUnique.mockImplementation(() => ({
        userId: 42,
        status,
        items,
      }));
      tx.order.updateMany.mockImplementation(() => {
        status = 'CANCELLED';
        return { count: 1 };
      });
      tx.product.updateMany.mockImplementation(({ where, data }) => {
        if (where.id === 7) return { count: 0 };
        stock += data.stock.increment;
        return { count: 1 };
      });
      await expect(
        service.cancelOrder(8, 42, 'CUSTOMER'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(status).toBe('PENDING');
      expect(stock).toBe(0);
      expect(tx.order.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('also restores stock when the admin status endpoint cancels', async () => {
      tx.order.findUnique.mockResolvedValue({ status: 'CONFIRMED', items });
      tx.order.updateMany.mockResolvedValue({ count: 1 });
      tx.order.findUniqueOrThrow.mockResolvedValue(updated);
      await service.updateStatus(8, OrderStatus.CANCELLED, 99);
      expect(tx.product.updateMany).toHaveBeenCalledTimes(2);
    });

    it('restores stock only once when both cancellation endpoints race', async () => {
      let releaseReads: () => void = () => undefined;
      const readsComplete = new Promise<void>((resolve) => {
        releaseReads = resolve;
      });
      let reads = 0;
      let status: OrderStatus = 'PENDING';
      tx.order.findUnique.mockImplementation(async () => {
        reads++;
        if (reads === 2) releaseReads();
        await readsComplete;
        return { userId: 42, status: 'PENDING', items };
      });
      tx.order.updateMany.mockImplementation(({ where, data }) => {
        if (where.status !== status) return { count: 0 };
        status = data.status;
        return { count: 1 };
      });
      tx.order.findUniqueOrThrow.mockResolvedValue(updated);
      const results = await Promise.allSettled([
        service.cancelOrder(8, 42, 'CUSTOMER'),
        service.updateStatus(8, 'CANCELLED', 99),
      ]);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const rejected = results.find((result) => result.status === 'rejected');
      expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(
        ConflictException,
      );
      expect(tx.product.updateMany).toHaveBeenCalledTimes(2);
      expect(tx.orderStatusHistory.create).toHaveBeenCalledTimes(1);
    });
  });

  it('lists filtered orders with pagination, sorting and safe selections for admins', async () => {
    const records = [
      {
        id: 8,
        userId: 4,
        status: 'SHIPPED',
        totalAmount: new Prisma.Decimal('12'),
        createdAt: new Date(),
        updatedAt: new Date(),
        user: {
          id: 4,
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
      },
    ];
    prisma.order.findMany.mockResolvedValue(records);
    prisma.order.count.mockResolvedValue(21);
    const query = Object.assign(new QueryOrdersDto(), {
      page: 2,
      limit: 10,
      status: 'SHIPPED' as const,
      userId: 4,
      sortBy: 'totalAmount' as const,
      order: 'asc' as const,
    });

    expect(await service.findAll(query)).toEqual({
      data: records,
      meta: { total: 21, page: 2, limit: 10, totalPages: 3 },
    });
    expect(prisma.order.findMany).toHaveBeenCalledWith({
      where: { status: 'SHIPPED', userId: 4 },
      skip: 10,
      take: 10,
      orderBy: [{ totalAmount: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        userId: true,
        status: true,
        totalAmount: true,
        createdAt: true,
        updatedAt: true,
        items: {
          select: {
            id: true,
            productId: true,
            quantity: true,
            unitPrice: true,
            subtotal: true,
            product: { select: { id: true, name: true, sku: true } },
          },
        },
        user: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
      },
    });
    expect(prisma.order.count).toHaveBeenCalledWith({
      where: { status: 'SHIPPED', userId: 4 },
    });
  });

  it.each([
    [{}, {}],
    [{ userId: 4 }, { userId: 4 }],
    [{ status: 'PENDING' as const }, { status: 'PENDING' }],
  ])(
    'applies optional filters and returns empty results correctly',
    async (filter, where) => {
      prisma.order.findMany.mockResolvedValue([]);
      prisma.order.count.mockResolvedValue(0);
      expect(
        await service.findAll(Object.assign(new QueryOrdersDto(), filter)),
      ).toEqual({
        data: [],
        meta: { total: 0, page: 1, limit: 10, totalPages: 0 },
      });
      expect(prisma.order.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          skip: 0,
          take: 10,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      );
      expect(prisma.order.count).toHaveBeenCalledWith({ where });
    },
  );

  it('lists only the authenticated user orders with safe item and product fields', async () => {
    const orders = [
      {
        id: 8,
        status: 'PENDING',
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
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    prisma.order.findMany.mockResolvedValue(orders);
    prisma.order.count.mockResolvedValue(21);
    const query = Object.assign(new QueryMyOrdersDto(), {
      page: 2,
      limit: 10,
      status: 'PENDING' as const,
      sortBy: 'totalAmount' as const,
      order: 'asc' as const,
    });

    expect(await service.findMyOrders(42, query)).toEqual({
      data: orders,
      meta: { total: 21, page: 2, limit: 10, totalPages: 3 },
    });
    expect(prisma.order.findMany).toHaveBeenCalledWith({
      where: { userId: 42, status: 'PENDING' },
      skip: 10,
      take: 10,
      orderBy: [{ totalAmount: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        status: true,
        totalAmount: true,
        createdAt: true,
        updatedAt: true,
        items: {
          select: {
            id: true,
            productId: true,
            quantity: true,
            unitPrice: true,
            subtotal: true,
            product: { select: { id: true, name: true, sku: true } },
          },
        },
      },
    });
    expect(prisma.order.count).toHaveBeenCalledWith({
      where: { userId: 42, status: 'PENDING' },
    });
  });

  it('returns an empty page with the default sorting and metadata', async () => {
    prisma.order.findMany.mockResolvedValue([]);
    prisma.order.count.mockResolvedValue(0);
    expect(await service.findMyOrders(8, new QueryMyOrdersDto())).toEqual({
      data: [],
      meta: { total: 0, page: 1, limit: 10, totalPages: 0 },
    });
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 8 },
        skip: 0,
        take: 10,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
    expect(prisma.order.count).toHaveBeenCalledWith({ where: { userId: 8 } });
  });

  it.each([
    { userId: 42, role: 'CUSTOMER' as const },
    { userId: 99, role: 'ADMIN' as const },
  ])(
    'returns order details to the owner or an admin',
    async ({ userId, role }) => {
      const order = {
        id: 8,
        userId: 42,
        status: 'PENDING',
        totalAmount: new Prisma.Decimal('20'),
        createdAt: new Date(),
        updatedAt: new Date(),
        user: {
          id: 42,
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
      prisma.order.findUnique.mockResolvedValue(order);

      expect(await service.findOne(8, userId, role)).toEqual({ data: order });
      expect(prisma.order.findUnique).toHaveBeenCalledWith({
        where: { id: 8 },
        select: {
          id: true,
          userId: true,
          status: true,
          totalAmount: true,
          createdAt: true,
          updatedAt: true,
          items: {
            select: {
              id: true,
              productId: true,
              quantity: true,
              unitPrice: true,
              subtotal: true,
              product: { select: { id: true, name: true, sku: true } },
            },
          },
          user: {
            select: { id: true, email: true, firstName: true, lastName: true },
          },
        },
      });
    },
  );

  it('rejects a customer viewing another customer order', async () => {
    prisma.order.findUnique.mockResolvedValue({ id: 8, userId: 42 });
    await expect(service.findOne(8, 99, 'CUSTOMER')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('returns not found when the order does not exist', async () => {
    prisma.order.findUnique.mockResolvedValue(null);
    await expect(service.findOne(999, 42, 'ADMIN')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('creates a pending order for the authenticated user with the database price', async () => {
    const result = await service.create(42, {
      items: [{ productId: 1, quantity: 3 }],
    });

    expect(tx.product.updateMany).toHaveBeenCalledWith({
      where: { id: 1, isActive: true, deletedAt: null, stock: { gte: 3 } },
      data: { stock: { decrement: 3 } },
    });
    expect(tx.order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          statusHistory: { create: { status: 'PENDING', changedBy: 42 } },
        }),
      }),
    );
    expect(result.data).toMatchObject({
      userId: 42,
      status: 'PENDING',
      totalAmount: new Prisma.Decimal('0.3'),
      items: [
        {
          productId: 1,
          quantity: 3,
          unitPrice: new Prisma.Decimal('0.1'),
          subtotal: new Prisma.Decimal('0.3'),
        },
      ],
    });
  });

  it('uses exact decimal arithmetic and reserves multiple products in ID order', async () => {
    const result = await service.create(7, {
      items: [
        { productId: 3, quantity: 2 },
        { productId: 1, quantity: 3 },
      ],
    });

    expect(
      tx.product.updateMany.mock.calls.map(([args]) => args.where.id),
    ).toEqual([1, 3]);
    expect(result.data.totalAmount.toString()).toBe('0.7');
    expect(
      result.data.items.map((item: { subtotal: Prisma.Decimal }) =>
        item.subtotal.toString(),
      ),
    ).toEqual(['0.3', '0.4']);
  });

  it.each([
    [null, NotFoundException],
    [{ isActive: true, deletedAt: new Date() }, NotFoundException],
    [{ isActive: false, deletedAt: null }, BadRequestException],
    [{ isActive: true, deletedAt: null }, BadRequestException],
  ])(
    'rejects a missing or unavailable product %#',
    async (product, exception) => {
      tx.product.updateMany.mockResolvedValue({ count: 0 });
      tx.product.findUnique.mockResolvedValue(product);

      await expect(
        service.create(7, { items: [{ productId: 1, quantity: 1 }] }),
      ).rejects.toBeInstanceOf(exception);
    },
  );

  it('aborts the transaction when a later reservation fails', async () => {
    tx.product.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    tx.product.findUnique.mockResolvedValue({
      isActive: true,
      deletedAt: null,
    });
    await expect(
      service.create(7, {
        items: [
          { productId: 1, quantity: 1 },
          { productId: 2, quantity: 1 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects totals outside the database decimal range', async () => {
    tx.product.findUniqueOrThrow.mockResolvedValue({
      price: new Prisma.Decimal('99999999.99'),
    });
    await expect(
      service.create(7, { items: [{ productId: 1, quantity: 2147483647 }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.order.create).not.toHaveBeenCalled();
  });
});
