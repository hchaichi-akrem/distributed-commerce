import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  Prisma,
  NotificationType,
  UserRole,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FindNotificationsDto } from './dto/find-notifications.dto.js';
import type { NotificationPayload } from './interfaces/notification-payload.interface.js';
import {
  NOTIFICATION_EVENTS,
  type LowStockNotificationEvent,
  type OrderNotificationEvent,
  type PaymentNotificationEvent,
  type ShipmentNotificationEvent,
} from './events/notification.events.js';

@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.logger.log('Notifications module initialized');
  }

  async createNotification(userId: number, payload: NotificationPayload) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }
    const data =
      payload.eventKey || payload.data
        ? {
            ...payload.data,
            ...(payload.eventKey ? { eventKey: payload.eventKey } : {}),
          }
        : undefined;
    const notificationData = {
      userId,
      type: payload.type,
      title: payload.title,
      message: payload.message,
      data,
    };
    if (!payload.eventKey) {
      return {
        data: await this.prisma.notification.create({ data: notificationData }),
      };
    }
    const eventKey = payload.eventKey;
    return this.prisma.$transaction(async (tx) => {
      const delivery = await tx.notificationDelivery.createMany({
        data: [{ userId, eventKey }],
        skipDuplicates: true,
      });
      if (delivery.count === 0) {
        return {
          data: await tx.notification.findFirst({
            where: { userId, data: { path: ['eventKey'], equals: eventKey } },
          }),
        };
      }
      return { data: await tx.notification.create({ data: notificationData }) };
    });
  }

  async createManyNotifications(
    recipientIds: number[],
    payload: NotificationPayload,
  ): Promise<{ count: number }> {
    if (recipientIds.some((id) => !Number.isInteger(id) || id < 1)) {
      throw new BadRequestException('Recipient IDs must be positive integers');
    }
    const uniqueIds = [...new Set(recipientIds)];
    if (uniqueIds.length === 0) return { count: 0 };

    const users = await this.prisma.user.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true },
    });
    if (users.length !== uniqueIds.length) {
      throw new NotFoundException(
        'One or more notification recipients were not found',
      );
    }

    const data =
      payload.eventKey || payload.data
        ? {
            ...payload.data,
            ...(payload.eventKey ? { eventKey: payload.eventKey } : {}),
          }
        : undefined;
    const notificationData = (userId: number) => ({
      userId,
      type: payload.type,
      title: payload.title,
      message: payload.message,
      data,
    });
    if (!payload.eventKey) {
      return this.prisma.notification.createMany({
        data: users.map((user) => notificationData(user.id)),
      });
    }
    const eventKey = payload.eventKey;
    return this.prisma.$transaction(async (tx) => {
      const deliveries = await tx.notificationDelivery.createManyAndReturn({
        data: users.map(({ id }) => ({ userId: id, eventKey })),
        skipDuplicates: true,
        select: { userId: true },
      });
      if (deliveries.length === 0) return { count: 0 };
      return tx.notification.createMany({
        data: deliveries.map(({ userId }) => notificationData(userId)),
      });
    });
  }

  async findAll(userId: number, query: FindNotificationsDto) {
    const { page, limit, isRead, type, order } = query;
    const where: Prisma.NotificationWhereInput = {
      userId,
      ...(isRead !== undefined && { isRead }),
      ...(type !== undefined && { type }),
    };
    const [data, total] = await this.prisma.$transaction(
      async (tx) => {
        const data = await tx.notification.findMany({
          where,
          skip: (page - 1) * limit,
          take: limit,
          orderBy: [{ createdAt: order }, { id: order }],
        });
        const total = await tx.notification.count({ where });
        return [data, total] as const;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(id: number, userId: number) {
    const notification = await this.prisma.notification.findFirst({
      where: { id, userId },
    });
    if (!notification) {
      throw new NotFoundException(`Notification with ID ${id} not found`);
    }
    return { data: notification };
  }

  async getUnreadCount(userId: number) {
    const count = await this.prisma.notification.count({
      where: { userId, isRead: false },
    });
    return { data: { unreadCount: count } };
  }

  async markAsRead(id: number, userId: number) {
    await this.prisma.notification.updateMany({
      where: { id, userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return this.findOne(id, userId);
  }

  async markAllAsRead(userId: number) {
    const readAt = new Date();
    const result = await this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true, readAt },
    });
    return { data: { updatedCount: result.count } };
  }

  async deleteNotification(id: number, userId: number) {
    const result = await this.prisma.notification.deleteMany({
      where: { id, userId },
    });
    if (result.count === 0) {
      throw new NotFoundException(`Notification with ID ${id} not found`);
    }
    return { data: { deleted: true } };
  }

  async deleteAllRead(userId: number) {
    const result = await this.prisma.notification.deleteMany({
      where: { userId, isRead: true },
    });
    return { data: { deletedCount: result.count } };
  }

  @OnEvent(NOTIFICATION_EVENTS.ORDER_CREATED)
  @OnEvent(NOTIFICATION_EVENTS.ORDER_STATUS_CHANGED)
  async handleOrderEvent(event: OrderNotificationEvent) {
    const typeByStatus: Partial<
      Record<OrderNotificationEvent['status'], NotificationType>
    > = {
      PENDING: NotificationType.ORDER_CREATED,
      CONFIRMED: NotificationType.ORDER_CONFIRMED,
      SHIPPED: NotificationType.ORDER_SHIPPED,
      DELIVERED: NotificationType.ORDER_DELIVERED,
      CANCELLED: NotificationType.ORDER_CANCELLED,
    };
    const type = typeByStatus[event.status];
    if (!type) return;
    const statusLabel =
      event.status.charAt(0) + event.status.slice(1).toLowerCase();
    await this.createNotificationSafely(event.userId, {
      type,
      title: `Order ${statusLabel}`,
      message: `Order #${event.orderId} is ${statusLabel.toLowerCase()}.`,
      data: { orderId: event.orderId, status: event.status },
      eventKey: `order:${event.orderId}:${event.status}`,
    });
  }

  @OnEvent(NOTIFICATION_EVENTS.SHIPMENT_STATUS_CHANGED)
  async handleShipmentEvent(event: ShipmentNotificationEvent) {
    const typeByStatus: Partial<
      Record<ShipmentNotificationEvent['status'], NotificationType>
    > = {
      PENDING: NotificationType.SHIPMENT_CREATED,
      SHIPPED: NotificationType.SHIPMENT_SHIPPED,
      IN_TRANSIT: NotificationType.SHIPMENT_IN_TRANSIT,
      OUT_FOR_DELIVERY: NotificationType.SHIPMENT_OUT_FOR_DELIVERY,
      DELIVERED: NotificationType.SHIPMENT_DELIVERED,
      FAILED: NotificationType.SHIPMENT_FAILED,
      RETURNED: NotificationType.SHIPMENT_RETURNED,
      CANCELLED: NotificationType.SHIPMENT_CANCELLED,
    };
    const type = typeByStatus[event.status];
    if (!type) return;
    const label =
      event.status.charAt(0) + event.status.slice(1).toLowerCase().replaceAll('_', ' ');
    await this.createNotificationSafely(event.userId, {
      type,
      title: `Shipment ${label}`,
      message: `Shipment ${event.trackingNumber} for order #${event.orderId} is ${label.toLowerCase()}.`,
      data: {
        shipmentId: event.shipmentId,
        orderId: event.orderId,
        status: event.status,
        trackingNumber: event.trackingNumber,
      },
      eventKey: `shipment:${event.shipmentId}:history:${event.historyId}`,
    });
  }

  @OnEvent(NOTIFICATION_EVENTS.PAYMENT_PROCESSED)
  async handlePaymentEvent(event: PaymentNotificationEvent) {
    await this.createNotificationSafely(event.userId, {
      type:
        event.status === 'SUCCEEDED'
          ? NotificationType.PAYMENT_SUCCEEDED
          : NotificationType.PAYMENT_FAILED,
      title:
        event.status === 'SUCCEEDED' ? 'Payment succeeded' : 'Payment failed',
      message:
        event.status === 'SUCCEEDED'
          ? `Payment for order #${event.orderId} succeeded.`
          : `Payment for order #${event.orderId} failed.`,
      data: {
        paymentId: event.paymentId,
        orderId: event.orderId,
        status: event.status,
      },
      eventKey: `payment:${event.paymentId}:${event.status}`,
    });
  }

  @OnEvent(NOTIFICATION_EVENTS.LOW_STOCK)
  async handleLowStockEvent(event: LowStockNotificationEvent) {
    try {
      const admins = await this.prisma.user.findMany({
        where: { role: UserRole.ADMIN, isActive: true },
        select: { id: true },
      });
      await this.createManyNotifications(
        admins.map((admin) => admin.id),
        {
          type: NotificationType.LOW_STOCK,
          title: 'Low stock detected',
          message: `${event.productName ?? `Product #${event.productId}`} is low on stock (${event.availableQuantity} available).`,
          data: {
            productId: event.productId,
            availableQuantity: event.availableQuantity,
            lowStockThreshold: event.lowStockThreshold,
          },
          eventKey: `low-stock:${event.productId}:movement:${event.movementId}`,
        },
      );
    } catch (error: unknown) {
      this.logger.error(
        `Failed to create low-stock notifications: ${this.errorMessage(error)}`,
      );
    }
  }

  private async createNotificationSafely(
    userId: number,
    payload: NotificationPayload,
  ) {
    try {
      await this.createNotification(userId, payload);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to create notification for user ${userId}: ${this.errorMessage(error)}`,
      );
    }
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
