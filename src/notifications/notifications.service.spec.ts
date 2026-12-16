import { NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { NotificationType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationsService } from './notifications.service.js';

describe('NotificationsService', () => {
  let service: NotificationsService;
  const prisma = {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    notification: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      createMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };
  const notificationTx = {
    notificationDelivery: { createMany: vi.fn() },
    notification: { create: vi.fn() },
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(NotificationsService);
  });

  it('creates a notification for an existing user', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 1 });
    prisma.notification.findFirst.mockResolvedValue(null);
    prisma.notification.create.mockResolvedValue({
      id: 1,
      userId: 1,
      type: NotificationType.ORDER_CREATED,
      title: 'Order created',
      message: 'Order #1 created',
    });

    const result = await service.createNotification(1, {
      type: NotificationType.ORDER_CREATED,
      title: 'Order created',
      message: 'Order #1 created',
    });

    expect(result.data?.id).toBe(1);
  });

  it('deduplicates shipment notifications by transition history, not repeated status', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 42 });
    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof notificationTx) => unknown) =>
        callback(notificationTx),
    );
    notificationTx.notificationDelivery.createMany.mockResolvedValue({
      count: 1,
    });
    notificationTx.notification.create.mockResolvedValue({ id: 1 });

    await service.handleShipmentEvent({
      shipmentId: 7,
      historyId: 100,
      orderId: 8,
      userId: 42,
      status: 'IN_TRANSIT',
      trackingNumber: 'SHP-0123456789ABCDEF',
    });
    await service.handleShipmentEvent({
      shipmentId: 7,
      historyId: 102,
      orderId: 8,
      userId: 42,
      status: 'IN_TRANSIT',
      trackingNumber: 'SHP-0123456789ABCDEF',
    });

    expect(notificationTx.notificationDelivery.createMany).toHaveBeenNthCalledWith(
      1,
      { data: [{ userId: 42, eventKey: 'shipment:7:history:100' }], skipDuplicates: true },
    );
    expect(notificationTx.notificationDelivery.createMany).toHaveBeenNthCalledWith(
      2,
      { data: [{ userId: 42, eventKey: 'shipment:7:history:102' }], skipDuplicates: true },
    );
  });

  it('rejects notification creation for a missing user', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(
      service.createNotification(99, {
        type: NotificationType.ORDER_CREATED,
        title: 'Test',
        message: 'Test',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('creates many unique notifications and handles an empty list', async () => {
    prisma.user.findMany.mockResolvedValue([{ id: 1 }, { id: 2 }]);
    prisma.notification.findMany.mockResolvedValue([]);
    prisma.notification.createMany.mockResolvedValue({ count: 2 });

    await expect(
      service.createManyNotifications([1, 1, 2], {
        type: NotificationType.LOW_STOCK,
        title: 'Low stock',
        message: 'Low stock',
      }),
    ).resolves.toEqual({ count: 2 });

    await expect(
      service.createManyNotifications([], {
        type: NotificationType.LOW_STOCK,
        title: 'Low stock',
        message: 'Low stock',
      }),
    ).resolves.toEqual({ count: 0 });
  });

  it('rejects invalid or missing recipients instead of silently omitting them', async () => {
    const payload = {
      type: NotificationType.LOW_STOCK,
      title: 'Low stock',
      message: 'Low stock',
    };
    await expect(
      service.createManyNotifications([0], payload),
    ).rejects.toThrow();
    prisma.user.findMany.mockResolvedValue([{ id: 1 }]);
    await expect(
      service.createManyNotifications([1, 2], payload),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('propagates database failures for direct notification creation', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 1 });
    prisma.notification.create.mockRejectedValue(
      new Error('database unavailable'),
    );
    await expect(
      service.createNotification(1, {
        type: NotificationType.ORDER_CREATED,
        title: 'Test',
        message: 'Test',
      }),
    ).rejects.toThrow('database unavailable');
  });

  it('filters and paginates notifications at the database level', async () => {
    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof prisma) => unknown) => callback(prisma),
    );
    prisma.notification.findMany.mockResolvedValue([
      { id: 1, userId: 1, isRead: false },
    ]);
    prisma.notification.count.mockResolvedValue(1);

    const result = await service.findAll(1, {
      page: 1,
      limit: 10,
      isRead: false,
      type: NotificationType.ORDER_CREATED,
      sortBy: 'createdAt',
      order: 'desc',
    });

    expect(prisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 1,
          isRead: false,
          type: NotificationType.ORDER_CREATED,
        },
      }),
    );
    expect(result.meta.total).toBe(1);
  });

  it('enforces notification ownership', async () => {
    prisma.notification.findFirst.mockResolvedValue(null);
    await expect(service.findOne(1, 2)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('returns unread count', async () => {
    prisma.notification.count.mockResolvedValue(4);
    await expect(service.getUnreadCount(1)).resolves.toEqual({
      data: { unreadCount: 4 },
    });
  });

  it('preserves readAt when already read', async () => {
    const readAt = new Date('2026-01-01T12:00:00Z');
    prisma.notification.findFirst.mockResolvedValue({
      id: 1,
      userId: 1,
      isRead: true,
      readAt,
    });
    await expect(service.markAsRead(1, 1)).resolves.toEqual({
      data: expect.objectContaining({ readAt }),
    });
    expect(prisma.notification.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 1, userId: 1, isRead: false } }),
    );
  });

  it('marks a notification read once', async () => {
    prisma.notification.findFirst.mockResolvedValue({
      id: 1,
      userId: 1,
      isRead: true,
      readAt: new Date(),
    });
    prisma.notification.updateMany.mockResolvedValue({ count: 1 });
    expect((await service.markAsRead(1, 1)).data.isRead).toBe(true);
  });

  it('marks all and deletes all read only for the owner', async () => {
    prisma.notification.updateMany.mockResolvedValue({ count: 3 });
    prisma.notification.deleteMany.mockResolvedValue({ count: 2 });
    await expect(service.markAllAsRead(1)).resolves.toEqual({
      data: { updatedCount: 3 },
    });
    await expect(service.deleteAllRead(1)).resolves.toEqual({
      data: { deletedCount: 2 },
    });
  });

  it('deletes a notification only after ownership is found', async () => {
    prisma.notification.deleteMany.mockResolvedValue({ count: 1 });
    await expect(service.deleteNotification(1, 1)).resolves.toEqual({
      data: { deleted: true },
    });
    expect(prisma.notification.deleteMany).toHaveBeenCalledWith({
      where: { id: 1, userId: 1 },
    });
  });
});
