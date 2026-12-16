import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomBytes } from 'node:crypto';
import {
  OrderStatus,
  ShipmentStatus,
  UserRole,
} from '../generated/prisma/client.js';
import type { UserRole as UserRoleType } from '../generated/prisma/enums.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { lockOrder } from '../orders/order-lock.js';
import {
  NOTIFICATION_EVENTS,
  type ShipmentNotificationEvent,
} from '../notifications/events/notification.events.js';
import { CreateShipmentDto } from './dto/create-shipment.dto.js';
import { QueryShipmentsDto } from './dto/query-shipments.dto.js';
import { UpdateShipmentDto } from './dto/update-shipment.dto.js';
import { UpdateShipmentStatusDto } from './dto/update-shipment-status.dto.js';

const statusTransitions: Record<ShipmentStatus, readonly ShipmentStatus[]> = {
  PENDING: [ShipmentStatus.READY_FOR_SHIPMENT, ShipmentStatus.CANCELLED],
  READY_FOR_SHIPMENT: [ShipmentStatus.SHIPPED, ShipmentStatus.CANCELLED],
  SHIPPED: [ShipmentStatus.IN_TRANSIT, ShipmentStatus.FAILED],
  IN_TRANSIT: [ShipmentStatus.OUT_FOR_DELIVERY, ShipmentStatus.FAILED],
  OUT_FOR_DELIVERY: [ShipmentStatus.DELIVERED, ShipmentStatus.FAILED],
  DELIVERED: [ShipmentStatus.RETURNED],
  FAILED: [ShipmentStatus.IN_TRANSIT, ShipmentStatus.RETURNED],
  RETURNED: [],
  CANCELLED: [],
};

const shipmentSelect = {
  id: true,
  orderId: true,
  trackingNumber: true,
  carrier: true,
  status: true,
  shippingAddress: true,
  estimatedDeliveryAt: true,
  shippedAt: true,
  deliveredAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ShipmentSelect;

@Injectable()
export class ShippingService {
  private readonly logger = new Logger(ShippingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ordersService: OrdersService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async create(dto: CreateShipmentDto, changedBy: number) {
    let shipment;
    let orderUserId: number | undefined;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const trackingNumber = this.generateTrackingNumber();
      try {
        shipment = await this.prisma.$transaction(
          async (tx) => {
            await lockOrder(tx, dto.orderId);
            const order = await tx.order.findUnique({
              where: { id: dto.orderId },
              select: {
                id: true,
                userId: true,
                status: true,
                shipment: { select: { id: true } },
              },
            });
            if (!order) {
              throw new NotFoundException(
                `Order with ID ${dto.orderId} not found`,
              );
            }
            if (
              order.status !== OrderStatus.CONFIRMED &&
              order.status !== OrderStatus.PROCESSING
            ) {
              throw new BadRequestException(
                `Order status ${order.status} is not eligible for shipping`,
              );
            }
            if (order.shipment) {
              throw new ConflictException(
                `Order ${dto.orderId} already has a shipment`,
              );
            }
            const created = await tx.shipment.create({
              data: {
                orderId: dto.orderId,
                trackingNumber,
                carrier: dto.carrier,
                status: ShipmentStatus.PENDING,
                shippingAddress: dto.shippingAddress as unknown as Prisma.InputJsonObject,
                estimatedDeliveryAt: dto.estimatedDeliveryAt
                  ? new Date(dto.estimatedDeliveryAt)
                  : null,
                history: {
                  create: {
                    previousStatus: null,
                    newStatus: ShipmentStatus.PENDING,
                    changedBy,
                  },
                },
              },
              select: {
                ...shipmentSelect,
                history: { select: { id: true } },
              },
            });
            orderUserId = order.userId;
            return created;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
        );
        break;
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          continue;
        }
        throw error;
      }
    }
    if (!shipment) throw new ConflictException('Could not generate a unique tracking number');

    const historyId = shipment.history[0]?.id;
    if (historyId === undefined || orderUserId === undefined) {
      throw new ConflictException('Shipment creation did not return its initial history');
    }
    const { history: _history, ...shipmentData } = shipment;
    await this.emitShipmentEvent({
      shipmentId: shipment.id,
      historyId,
      orderId: dto.orderId,
      userId: orderUserId,
      status: ShipmentStatus.PENDING,
      trackingNumber: shipment.trackingNumber,
    });
    return { data: shipmentData };
  }

  async findAll(query: QueryShipmentsDto) {
    const { page, limit, search, orderId, carrier, status, order } = query;
    const where: Prisma.ShipmentWhereInput = {
      ...(search && { trackingNumber: { contains: search, mode: 'insensitive' } }),
      ...(orderId !== undefined && { orderId }),
      ...(carrier !== undefined && { carrier }),
      ...(status !== undefined && { status }),
    };
    const [data, total] = await this.prisma.$transaction(
      async (tx) => {
        const data = await tx.shipment.findMany({
          where,
          skip: (page - 1) * limit,
          take: limit,
          orderBy: [{ createdAt: order }, { id: order }],
          select: {
            ...shipmentSelect,
            order: {
              select: {
                id: true,
                status: true,
                userId: true,
                totalAmount: true,
              },
            },
          },
        });
        const total = await tx.shipment.count({ where });
        return [data, total] as const;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async findOne(id: number) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id },
      select: {
        ...shipmentSelect,
        order: {
          select: {
            id: true,
            userId: true,
            status: true,
            totalAmount: true,
            createdAt: true,
          },
        },
        history: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!shipment) throw new NotFoundException(`Shipment with ID ${id} not found`);
    return { data: shipment };
  }

  async track(trackingNumber: string) {
    if (!/^SHP-[A-Z0-9]{18}$/.test(trackingNumber)) {
      throw new BadRequestException('Invalid tracking number format');
    }
    const shipment = await this.prisma.shipment.findUnique({
      where: { trackingNumber },
      select: {
        trackingNumber: true,
        carrier: true,
        status: true,
        estimatedDeliveryAt: true,
        shippedAt: true,
        deliveredAt: true,
      },
    });
    if (!shipment) throw new NotFoundException('Shipment not found');
    return { data: shipment };
  }

  async findForOrder(orderId: number, userId: number, role: UserRoleType) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { userId: true },
    });
    if (!order) throw new NotFoundException(`Order with ID ${orderId} not found`);
    if (role !== 'ADMIN' && order.userId !== userId) {
      throw new ForbiddenException('You do not have permission to access this resource');
    }
    const shipment = await this.prisma.shipment.findUnique({
      where: { orderId },
      select: {
        ...shipmentSelect,
        history: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!shipment) throw new NotFoundException(`Shipment for order ${orderId} not found`);
    return { data: shipment };
  }

  async updateStatus(id: number, dto: UpdateShipmentStatusDto, changedBy: number) {
    const link = await this.prisma.shipment.findUnique({
      where: { id },
      select: { orderId: true },
    });
    if (!link) throw new NotFoundException(`Shipment with ID ${id} not found`);

    const result = await this.prisma.$transaction(
      async (tx) => {
        await lockOrder(tx, link.orderId);
        await tx.$queryRaw<Array<{ id: number }>>`
          SELECT "id" FROM "Shipment" WHERE "id" = ${id} FOR UPDATE
        `;
        const shipment = await tx.shipment.findUnique({
          where: { id },
          select: {
            ...shipmentSelect,
            order: { select: { id: true, userId: true, status: true } },
          },
        });
        if (!shipment) throw new NotFoundException(`Shipment with ID ${id} not found`);
        if (dto.status === shipment.status) {
          throw new BadRequestException('Shipment is already in the requested status');
        }
        if (!statusTransitions[shipment.status].includes(dto.status)) {
          throw new BadRequestException(
            `Cannot change shipment status from ${shipment.status} to ${dto.status}`,
          );
        }

        let orderStatusChange:
          | {
              data: { id: number; userId: number };
              status: OrderStatus;
              lowStockTransitions: Awaited<
                ReturnType<OrdersService['updateStatusInTransaction']>
              >['lowStockTransitions'];
            }
          | undefined;
        if (dto.status === ShipmentStatus.CANCELLED) {
          const cancellation = await this.ordersService.cancelOrderInTransaction(
            tx,
            shipment.orderId,
            changedBy,
            UserRole.ADMIN,
            dto.note,
          );
          if (!cancellation.shipment) {
            throw new ConflictException(
              'Shipment could not be cancelled with its order',
            );
          }
          const cancelled = await tx.shipment.findUniqueOrThrow({
            where: { id },
            select: shipmentSelect,
          });
          return {
            shipment: cancelled,
            historyId: cancellation.shipment.historyId,
            orderUserId: cancellation.data.userId,
            orderStatusChange: {
              data: cancellation.data,
              status: OrderStatus.CANCELLED,
              lowStockTransitions: cancellation.lowStockTransitions,
            },
          };
        }

        const orderStatusForShipment: Partial<
          Record<ShipmentStatus, readonly OrderStatus[]>
        > = {
          PENDING: [OrderStatus.CONFIRMED, OrderStatus.PROCESSING],
          READY_FOR_SHIPMENT: [OrderStatus.CONFIRMED, OrderStatus.PROCESSING],
          SHIPPED: [OrderStatus.PROCESSING],
          IN_TRANSIT: [OrderStatus.SHIPPED],
          OUT_FOR_DELIVERY: [OrderStatus.SHIPPED],
          DELIVERED: [OrderStatus.SHIPPED],
          FAILED: [OrderStatus.SHIPPED],
          RETURNED: [OrderStatus.SHIPPED, OrderStatus.DELIVERED],
        };
        if (
          !orderStatusForShipment[dto.status]?.includes(shipment.order.status)
        ) {
          throw new BadRequestException(
            `Order status ${shipment.order.status} is incompatible with shipment status ${dto.status}`,
          );
        }

        if (
          dto.status === ShipmentStatus.SHIPPED ||
          dto.status === ShipmentStatus.DELIVERED
        ) {
          const orderStatus =
            dto.status === ShipmentStatus.SHIPPED
              ? OrderStatus.SHIPPED
              : OrderStatus.DELIVERED;
          const updatedOrder =
            await this.ordersService.updateStatusInTransaction(
              tx,
              shipment.orderId,
              orderStatus,
              changedBy,
              true,
            );
          orderStatusChange = {
            data: updatedOrder.data,
            status: orderStatus,
            lowStockTransitions: updatedOrder.lowStockTransitions,
          };
        }

        const now = new Date();
        const updated = await tx.shipment.update({
          where: { id, status: shipment.status },
          data: {
            status: dto.status,
            ...(dto.status === ShipmentStatus.SHIPPED && { shippedAt: now }),
            ...(dto.status === ShipmentStatus.DELIVERED && { deliveredAt: now }),
          },
          select: shipmentSelect,
        });
        const history = await tx.shipmentStatusHistory.create({
          data: {
            shipmentId: id,
            previousStatus: shipment.status,
            newStatus: dto.status,
            note: dto.note,
            changedBy,
          },
          select: { id: true },
        });
        return {
          shipment: updated,
          historyId: history.id,
          orderUserId: shipment.order.userId,
          orderStatusChange,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );

    if (result.orderStatusChange) {
      await this.ordersService.publishStatusChange(
        result.orderStatusChange.data,
        result.orderStatusChange.status,
        result.orderStatusChange.lowStockTransitions,
      );
    }
    if (result.historyId === undefined) {
      throw new ConflictException('Shipment transition did not return its history');
    }
    await this.emitShipmentEvent({
      shipmentId: result.shipment.id,
      historyId: result.historyId,
      orderId: result.shipment.orderId,
      userId: result.orderUserId,
      status: dto.status,
      trackingNumber: result.shipment.trackingNumber,
      note: dto.note,
    });
    return { data: result.shipment };
  }

  async update(id: number, dto: UpdateShipmentDto) {
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: number }>>`
        SELECT "id" FROM "Shipment" WHERE "id" = ${id} FOR UPDATE
      `;
      const shipment = await tx.shipment.findUnique({
        where: { id },
        select: { id: true, status: true },
      });
      if (!shipment) {
        throw new NotFoundException(`Shipment with ID ${id} not found`);
      }
      if (
        shipment.status !== ShipmentStatus.PENDING &&
        shipment.status !== ShipmentStatus.READY_FOR_SHIPMENT
      ) {
        throw new BadRequestException(
          'Shipment information cannot be changed after dispatch',
        );
      }
      if (
        dto.shippingAddress !== undefined &&
        shipment.status !== ShipmentStatus.PENDING
      ) {
        throw new BadRequestException(
          'Shipping address can only be changed while pending',
        );
      }
      return tx.shipment.update({
        where: { id, status: shipment.status },
        data: {
          ...(dto.carrier !== undefined && { carrier: dto.carrier }),
          ...(dto.estimatedDeliveryAt !== undefined && {
            estimatedDeliveryAt: new Date(dto.estimatedDeliveryAt),
          }),
          ...(dto.shippingAddress !== undefined && {
            shippingAddress: dto.shippingAddress as unknown as Prisma.InputJsonObject,
          }),
        },
        select: shipmentSelect,
      });
    });
    return { data: updated };
  }

  async getHistory(id: number, userId: number, role: UserRoleType) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id },
      select: { id: true, order: { select: { userId: true } } },
    });
    if (!shipment) throw new NotFoundException(`Shipment with ID ${id} not found`);
    if (role !== 'ADMIN' && shipment.order.userId !== userId) {
      throw new ForbiddenException('You do not have permission to access this resource');
    }
    const history = await this.prisma.shipmentStatusHistory.findMany({
      where: { shipmentId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return { data: history };
  }

  generateTrackingNumber(): string {
    const random = randomBytes(9).toString('hex').toUpperCase();
    return `SHP-${random}`;
  }

  private async emitShipmentEvent(event: ShipmentNotificationEvent): Promise<void> {
    try {
      await this.eventEmitter.emitAsync(NOTIFICATION_EVENTS.SHIPMENT_STATUS_CHANGED, event);
    } catch (error) {
      this.logger.error(
        `Shipment notification failed for shipment ${event.shipmentId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
