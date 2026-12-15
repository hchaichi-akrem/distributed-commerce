import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  UserRole,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockOrder } from '../orders/order-lock.js';
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from './payment-provider.js';
import {
  NOTIFICATION_EVENTS,
  type PaymentNotificationEvent,
} from '../notifications/events/notification.events.js';

const paymentSelect = {
  id: true,
  orderId: true,
  amount: true,
  status: true,
  method: true,
  transactionReference: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PaymentSelect;

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  async create(userId: number, dto: CreatePaymentDto) {
    const data = await this.prisma.$transaction(async (tx) => {
      // Serialize payment initiation with order status changes and cancellation.
      await lockOrder(tx, dto.orderId);
      const order = await tx.order.findUnique({
        where: { id: dto.orderId },
        select: { userId: true, status: true, totalAmount: true },
      });
      if (!order)
        throw new NotFoundException(`Order with ID ${dto.orderId} not found`);
      if (order.userId !== userId) {
        throw new ForbiddenException(
          'You do not have permission to access this resource',
        );
      }
      if (
        order.status !== OrderStatus.PENDING &&
        order.status !== OrderStatus.CONFIRMED
      ) {
        throw new ConflictException('Order is not eligible for payment');
      }
      if (
        await tx.payment.findUnique({
          where: { orderId: dto.orderId },
          select: { id: true },
        })
      ) {
        throw new ConflictException('A payment already exists for this order');
      }
      const payment = await tx.payment.create({
        data: {
          orderId: dto.orderId,
          amount: order.totalAmount,
          method: dto.method,
          status: PaymentStatus.PENDING,
        },
        select: paymentSelect,
      });
      if (dto.method === PaymentMethod.CASH_ON_DELIVERY) return payment;

      const result = await this.provider.process({
        id: payment.id,
        orderId: payment.orderId,
        amount: payment.amount,
      });
      const updated = await tx.payment.updateMany({
        where: { id: payment.id, status: PaymentStatus.PENDING },
        data: { status: result },
      });
      if (updated.count !== 1)
        throw new ConflictException('Payment has already been processed');
      return tx.payment.findUniqueOrThrow({
        where: { id: payment.id },
        select: paymentSelect,
      });
    });
    if (
      data.status === PaymentStatus.SUCCEEDED ||
      data.status === PaymentStatus.FAILED
    ) {
      await this.emitPaymentEvent({
        paymentId: data.id,
        orderId: data.orderId,
        userId,
        status: data.status,
      });
    }
    return { data };
  }

  private async emitPaymentEvent(
    event: PaymentNotificationEvent,
  ): Promise<void> {
    if (!this.eventEmitter) return;
    try {
      await this.eventEmitter.emitAsync(
        NOTIFICATION_EVENTS.PAYMENT_PROCESSED,
        event,
      );
    } catch (error: unknown) {
      this.logger.error(
        `Payment notification failed for payment ${event.paymentId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async findOne(id: number, currentUserId: number, role: UserRole) {
    const payment = await this.prisma.payment.findUnique({
      where: { id },
      select: { ...paymentSelect, order: { select: { userId: true } } },
    });
    if (!payment)
      throw new NotFoundException(`Payment with ID ${id} not found`);
    if (
      role !== UserRole.ADMIN &&
      (role !== UserRole.CUSTOMER || payment.order.userId !== currentUserId)
    ) {
      throw new ForbiddenException(
        'You do not have permission to access this resource',
      );
    }
    const { order: _order, ...data } = payment;
    return { data };
  }
}
