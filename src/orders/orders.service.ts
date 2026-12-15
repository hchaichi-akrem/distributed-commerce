import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma, OrderStatus } from '../generated/prisma/client.js';
import { UserRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateOrderDto } from './dto/create-order.dto.js';
import { QueryMyOrdersDto } from './dto/query-my-orders.dto.js';
import { QueryOrdersDto } from './dto/query-orders.dto.js';
import { lockOrder } from './order-lock.js';
import { InventoryService } from '../inventory/inventory.service.js';
import {
  NOTIFICATION_EVENTS,
  type OrderNotificationEvent,
} from '../notifications/events/notification.events.js';

const MAX_AMOUNT = new Prisma.Decimal('9999999999999999.99');
const orderStatusTransitions: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING: [OrderStatus.CONFIRMED, OrderStatus.CANCELLED],
  CONFIRMED: [OrderStatus.PROCESSING, OrderStatus.CANCELLED],
  PROCESSING: [OrderStatus.SHIPPED],
  SHIPPED: [OrderStatus.DELIVERED],
  DELIVERED: [],
  CANCELLED: [],
};
const orderItemWithProductSelect = {
  id: true,
  productId: true,
  quantity: true,
  unitPrice: true,
  subtotal: true,
  product: { select: { id: true, name: true, sku: true } },
} satisfies Prisma.OrderItemSelect;
const orderDetailsSelect = {
  id: true,
  userId: true,
  status: true,
  totalAmount: true,
  createdAt: true,
  updatedAt: true,
  items: { select: orderItemWithProductSelect },
  user: {
    select: { id: true, email: true, firstName: true, lastName: true },
  },
} satisfies Prisma.OrderSelect;
const orderStatusSelect = {
  id: true,
  userId: true,
  status: true,
  totalAmount: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.OrderSelect;
const cancellationItemsSelect = {
  productId: true,
  quantity: true,
} satisfies Prisma.OrderItemSelect;

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly inventoryService?: InventoryService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  async updateStatus(
    orderId: number,
    newStatus: OrderStatus,
    changedBy: number,
  ) {
    let lowStockTransitions: Awaited<
      ReturnType<InventoryService['deductForOrder']>
    > = [];
    const data = await this.prisma.$transaction(
      async (tx) => {
        const current = await tx.order.findUnique({
          where: { id: orderId },
          select: { status: true, items: { select: cancellationItemsSelect } },
        });
        if (!current) {
          throw new NotFoundException(`Order with ID ${orderId} not found`);
        }
        if (!orderStatusTransitions[current.status].includes(newStatus)) {
          throw new BadRequestException(
            `Cannot change order status from ${current.status} to ${newStatus}`,
          );
        }

        await lockOrder(tx, orderId);
        const updated = await tx.order.updateMany({
          where: { id: orderId, status: current.status },
          data: { status: newStatus },
        });
        if (updated.count !== 1) {
          throw new ConflictException('Order status changed concurrently');
        }
        if (newStatus === OrderStatus.CANCELLED) {
          await this.ensureNotPaid(tx, orderId);
          if (this.inventoryService) {
            const released = await this.inventoryService.releaseForOrder(
              tx,
              orderId,
              changedBy,
            );
            if (released === 0) {
              await this.inventoryService.restockLegacyCancelledOrder(
                tx,
                orderId,
                current.items,
                changedBy,
              );
            }
          } else {
            throw new ConflictException(
              'Inventory service is required to cancel an order',
            );
          }
        } else if (newStatus === OrderStatus.SHIPPED) {
          if (this.inventoryService) {
            const result = await this.inventoryService.deductForOrder(
              tx,
              orderId,
              changedBy,
            );
            if (Array.isArray(result)) lowStockTransitions = result;
          }
        }
        await tx.orderStatusHistory.create({
          data: { orderId, status: newStatus, changedBy },
        });
        return tx.order.findUniqueOrThrow({
          where: { id: orderId },
          select: orderStatusSelect,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    if (newStatus !== OrderStatus.PROCESSING) {
      await this.emitOrderEvent({
        orderId: data.id,
        userId: data.userId,
        status: newStatus,
      });
    }
    if (lowStockTransitions.length > 0) {
      await this.inventoryService?.emitLowStockTransitions(lowStockTransitions);
    }
    return { data };
  }

  async cancelOrder(
    orderId: number,
    currentUserId: number,
    currentUserRole: UserRole,
  ) {
    const data = await this.prisma.$transaction(
      async (tx) => {
        const order = await tx.order.findUnique({
          where: { id: orderId },
          select: {
            userId: true,
            status: true,
            items: { select: cancellationItemsSelect },
          },
        });
        if (!order) {
          throw new NotFoundException(`Order with ID ${orderId} not found`);
        }
        if (
          currentUserRole !== UserRole.ADMIN &&
          (currentUserRole !== UserRole.CUSTOMER ||
            order.userId !== currentUserId)
        ) {
          throw new ForbiddenException(
            'You do not have permission to access this resource',
          );
        }
        const cancellable =
          order.status === OrderStatus.PENDING ||
          (currentUserRole === UserRole.ADMIN &&
            order.status === OrderStatus.CONFIRMED);
        if (!cancellable) {
          throw new ConflictException('Order is no longer cancellable');
        }
        await lockOrder(tx, orderId);
        const updated = await tx.order.updateMany({
          where: { id: orderId, status: order.status },
          data: { status: OrderStatus.CANCELLED },
        });
        if (updated.count !== 1) {
          throw new ConflictException('Order status changed concurrently');
        }
        await this.ensureNotPaid(tx, orderId);
        if (this.inventoryService) {
          const released = await this.inventoryService.releaseForOrder(
            tx,
            orderId,
            currentUserId,
          );
          if (released === 0) {
            await this.inventoryService.restockLegacyCancelledOrder(
              tx,
              orderId,
              order.items,
              currentUserId,
            );
          }
        } else {
          throw new ConflictException(
            'Inventory service is required to cancel an order',
          );
        }
        await tx.orderStatusHistory.create({
          data: {
            orderId,
            status: OrderStatus.CANCELLED,
            changedBy: currentUserId,
          },
        });
        return tx.order.findUniqueOrThrow({
          where: { id: orderId },
          select: orderStatusSelect,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    await this.emitOrderEvent({
      orderId: data.id,
      userId: data.userId,
      status: 'CANCELLED',
    });
    return { data };
  }

  private async emitOrderEvent(event: OrderNotificationEvent): Promise<void> {
    if (!this.eventEmitter) return;
    try {
      await this.eventEmitter.emitAsync(
        NOTIFICATION_EVENTS.ORDER_STATUS_CHANGED,
        event,
      );
    } catch (error: unknown) {
      this.logger.error(
        `Order notification failed for order ${event.orderId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async ensureNotPaid(tx: Prisma.TransactionClient, orderId: number) {
    const payment = await tx.payment.findUnique({
      where: { orderId },
      select: { status: true },
    });
    if (payment?.status === 'SUCCEEDED') {
      throw new ConflictException(
        'A paid order cannot be cancelled without a refund',
      );
    }
  }

  async findAll(query: QueryOrdersDto) {
    const { page, limit, status, userId, sortBy, order } = query;
    const where = {
      ...(status !== undefined && { status }),
      ...(userId !== undefined && { userId }),
    };
    const [data, total] = await this.prisma.$transaction(
      async (tx) => {
        const data = await tx.order.findMany({
          where,
          skip: (page - 1) * limit,
          take: limit,
          orderBy: [{ [sortBy]: order }, { id: order }],
          select: orderDetailsSelect,
        });
        const total = await tx.order.count({ where });
        return [data, total] as const;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findMyOrders(userId: number, query: QueryMyOrdersDto) {
    const { page, limit, status, sortBy, order } = query;
    const where = { userId, ...(status !== undefined && { status }) };
    const [data, total] = await this.prisma.$transaction(
      async (tx) => {
        const data = await tx.order.findMany({
          where,
          skip: (page - 1) * limit,
          take: limit,
          orderBy: [{ [sortBy]: order }, { id: order }],
          select: {
            id: true,
            status: true,
            totalAmount: true,
            createdAt: true,
            updatedAt: true,
            items: { select: orderItemWithProductSelect },
          },
        });
        const total = await tx.order.count({ where });
        return [data, total] as const;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(
    orderId: number,
    currentUserId: number,
    currentUserRole: UserRole,
  ) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: orderDetailsSelect,
    });

    if (!order) {
      throw new NotFoundException(`Order with ID ${orderId} not found`);
    }
    if (currentUserRole !== UserRole.ADMIN && order.userId !== currentUserId) {
      throw new ForbiddenException(
        'You do not have permission to access this resource',
      );
    }
    return { data: order };
  }

  async findHistory(
    orderId: number,
    currentUserId: number,
    currentUserRole: UserRole,
  ) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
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
    if (!order) {
      throw new NotFoundException(`Order with ID ${orderId} not found`);
    }
    if (
      currentUserRole !== UserRole.ADMIN &&
      (currentUserRole !== UserRole.CUSTOMER || order.userId !== currentUserId)
    ) {
      throw new ForbiddenException(
        'You do not have permission to access this resource',
      );
    }
    return { data: order.statusHistory };
  }

  async create(userId: number, dto: CreateOrderDto) {
    let lowStockTransitions: Awaited<
      ReturnType<InventoryService['reserveForOrder']>
    > = [];
    const data = await this.prisma.$transaction(async (tx) => {
      let totalAmount = new Prisma.Decimal(0);
      const items: {
        productId: number;
        quantity: number;
        unitPrice: Prisma.Decimal;
        subtotal: Prisma.Decimal;
      }[] = [];

      // Acquire row locks in a consistent order to avoid cross-order deadlocks.
      for (const item of [...dto.items].sort(
        (a, b) => a.productId - b.productId,
      )) {
        if (!this.inventoryService) {
          throw new ConflictException(
            'Inventory service is required to create an order',
          );
        }
        const product = await tx.product.findUniqueOrThrow({
          where: { id: item.productId },
          select: { price: true, isActive: true, deletedAt: true },
        });
        if (product.deletedAt !== undefined && product.deletedAt) {
          throw new NotFoundException(
            `Product with ID ${item.productId} not found`,
          );
        }
        if (product.isActive !== undefined && !product.isActive) {
          throw new BadRequestException(
            `Product with ID ${item.productId} is inactive`,
          );
        }
        const subtotal = product.price.mul(item.quantity);
        totalAmount = totalAmount.add(subtotal);
        if (
          subtotal.greaterThan(MAX_AMOUNT) ||
          totalAmount.greaterThan(MAX_AMOUNT)
        ) {
          throw new BadRequestException(
            'Order amount exceeds the supported limit',
          );
        }
        items.push({
          productId: item.productId,
          quantity: item.quantity,
          unitPrice: product.price,
          subtotal,
        });
      }

      const order = await tx.order.create({
        data: {
          userId,
          status: OrderStatus.PENDING,
          totalAmount,
          items: { create: items },
          statusHistory: {
            create: { status: OrderStatus.PENDING, changedBy: userId },
          },
        },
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
            },
          },
        },
      });
      if (this.inventoryService) {
        const result = await this.inventoryService.reserveForOrder(
          tx,
          order.id,
          dto.items,
          userId,
        );
        if (Array.isArray(result)) lowStockTransitions = result;
      }
      return order;
    });

    await this.emitOrderEvent({
      orderId: data.id,
      userId: data.userId,
      status: 'PENDING',
    });
    if (lowStockTransitions.length > 0) {
      await this.inventoryService?.emitLowStockTransitions(lowStockTransitions);
    }
    return { data };
  }
}
