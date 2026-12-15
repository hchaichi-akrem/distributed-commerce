import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  Prisma,
  StockMovementType,
  StockReservationStatus,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryQueryDto } from './dto/inventory-query.dto.js';
import {
  NOTIFICATION_EVENTS,
  type LowStockNotificationEvent,
} from '../notifications/events/notification.events.js';

const MAX_STOCK = 2147483647;

export interface ReservationItem {
  productId: number;
  quantity: number;
}

export interface LowStockTransition {
  productId: number;
  movementId: number;
  beforeIsLowStock: boolean;
  afterIsLowStock: boolean;
  availableQuantity: number;
  lowStockThreshold: number;
  productName?: string;
}

@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  async initializeProduct(
    tx: Prisma.TransactionClient,
    productId: number,
    quantity: number,
  ): Promise<void> {
    const existing = await tx.inventory.findUnique({ where: { productId } });
    if (existing) return;
    await tx.inventory.create({
      data: { productId, quantity, reservedQuantity: 0 },
    });
    await tx.stockMovement.create({
      data: {
        productId,
        type: StockMovementType.INITIAL,
        quantity,
        reason: 'Initialized for product creation',
      },
    });
  }

  private async ensureInventory(
    tx: Prisma.TransactionClient,
    productId: number,
  ): Promise<void> {
    const inventory = await tx.inventory.findUnique({ where: { productId } });
    if (inventory) return;
    const product = await tx.product.findUnique({
      where: { id: productId },
      select: { stock: true },
    });
    if (!product)
      throw new NotFoundException(`Product with ID ${productId} not found`);
    await tx.inventory.create({
      data: { productId, quantity: product.stock, reservedQuantity: 0 },
    });
    await tx.stockMovement.create({
      data: {
        productId,
        type: StockMovementType.INITIAL,
        quantity: product.stock,
        reason:
          'Initialized missing inventory from Product.stock compatibility value',
      },
    });
  }

  async findAll(query: InventoryQueryDto) {
    const { page, limit, search, lowStock, sortBy, order } = query;
    const searchPattern = search ? `%${search}%` : null;
    const [rows, total] = await this.prisma.$transaction(async (tx) => {
      const sortColumn =
        sortBy === 'quantity'
          ? 'i."quantity"'
          : sortBy === 'reservedQuantity'
            ? 'i."reservedQuantity"'
            : sortBy === 'lowStockThreshold'
              ? 'i."lowStockThreshold"'
              : 'i."updatedAt"';
      const sortDirection = order === 'asc' ? 'ASC' : 'DESC';
      const lowClause = lowStock
        ? 'AND i."quantity" - i."reservedQuantity" <= i."lowStockThreshold"'
        : '';
      const searchClause = search
        ? 'AND (p."name" ILIKE $3 OR COALESCE(p."sku", \'\') ILIKE $3)'
        : '';
      const offset = (page - 1) * limit;
      const rows = search
        ? await tx.$queryRawUnsafe<
            Array<{
              productId: number;
              quantity: number;
              reservedQuantity: number;
              lowStockThreshold: number;
              updatedAt: Date;
              productName: string;
              sku: string | null;
            }>
          >(
            `SELECT i."productId", i."quantity", i."reservedQuantity", i."lowStockThreshold", i."updatedAt",
                    p."name" AS "productName", p."sku"
             FROM "Inventory" i
             JOIN "Product" p ON p."id" = i."productId"
             WHERE 1=1 ${lowClause} ${searchClause}
             ORDER BY ${sortColumn} ${sortDirection}, i."id" ${sortDirection}
             LIMIT $1 OFFSET $2`,
            limit,
            offset,
            searchPattern,
          )
        : await tx.$queryRawUnsafe<
            Array<{
              productId: number;
              quantity: number;
              reservedQuantity: number;
              lowStockThreshold: number;
              updatedAt: Date;
              productName: string;
              sku: string | null;
            }>
          >(
            `SELECT i."productId", i."quantity", i."reservedQuantity", i."lowStockThreshold", i."updatedAt",
                    p."name" AS "productName", p."sku"
             FROM "Inventory" i
             JOIN "Product" p ON p."id" = i."productId"
             WHERE 1=1 ${lowClause}
             ORDER BY ${sortColumn} ${sortDirection}, i."id" ${sortDirection}
             LIMIT $1 OFFSET $2`,
            limit,
            offset,
          );
      const countRows = search
        ? await tx.$queryRaw<Array<{ count: bigint }>>(
            Prisma.sql`
              SELECT COUNT(*)::bigint AS count
              FROM "Inventory" i
              JOIN "Product" p ON p."id" = i."productId"
              WHERE (${searchPattern} IS NULL
                OR p."name" ILIKE ${searchPattern}
                OR COALESCE(p."sku", '') ILIKE ${searchPattern})
              ${lowStock ? Prisma.sql`AND i."quantity" - i."reservedQuantity" <= i."lowStockThreshold"` : Prisma.sql``}
            `,
          )
        : await tx.$queryRaw<Array<{ count: bigint }>>(
            Prisma.sql`
              SELECT COUNT(*)::bigint AS count
              FROM "Inventory" i
              JOIN "Product" p ON p."id" = i."productId"
              ${lowStock ? Prisma.sql`WHERE i."quantity" - i."reservedQuantity" <= i."lowStockThreshold"` : Prisma.sql``}
            `,
          );
      return [rows, Number(countRows[0]?.count ?? 0)] as const;
    });

    const data = rows.map((row) => {
      const availableQuantity = row.quantity - row.reservedQuantity;
      return {
        productId: row.productId,
        productName: row.productName,
        sku: row.sku,
        quantity: row.quantity,
        reservedQuantity: row.reservedQuantity,
        availableQuantity,
        lowStockThreshold: row.lowStockThreshold,
        isLowStock: availableQuantity <= row.lowStockThreshold,
        updatedAt: row.updatedAt,
      };
    });
    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(productId: number) {
    const row = await this.prisma.inventory.findUnique({
      where: { productId },
      include: { product: { select: { name: true, sku: true } } },
    });
    if (!row)
      throw new NotFoundException(
        `Inventory for product ID ${productId} not found`,
      );
    const availableQuantity = row.quantity - row.reservedQuantity;
    return {
      data: {
        productId: row.productId,
        productName: row.product.name,
        sku: row.product.sku,
        quantity: row.quantity,
        reservedQuantity: row.reservedQuantity,
        availableQuantity,
        lowStockThreshold: row.lowStockThreshold,
        isLowStock: availableQuantity <= row.lowStockThreshold,
        updatedAt: row.updatedAt,
      },
    };
  }

  async restock(productId: number, quantity: number, createdBy: number) {
    return this.prisma.$transaction(async (tx) => {
      await this.ensureInventory(tx, productId);
      await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
      const updated = await tx.$queryRaw<Array<{ productId: number }>>`
        UPDATE "Inventory"
        SET "quantity" = "quantity" + ${quantity},
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "productId" = ${productId}
          AND "quantity" <= ${MAX_STOCK - quantity}
        RETURNING "productId"
      `;
      if (updated.length !== 1) {
        throw new ConflictException(
          `Cannot restock product with ID ${productId}: stock overflow`,
        );
      }
      await tx.product.update({
        where: { id: productId },
        data: { stock: { increment: quantity } },
      });
      await tx.stockMovement.create({
        data: {
          productId,
          type: StockMovementType.RESTOCK,
          quantity,
          createdBy,
        },
      });
      return this.findOneInTransaction(tx, productId);
    });
  }

  async adjustStock(
    productId: number,
    targetQuantity: number,
    reason: string,
    createdBy: number,
    lowStockThreshold?: number,
  ) {
    const result = await this.prisma.$transaction(async (tx) =>
      this.adjustStockInTransaction(
        tx,
        productId,
        targetQuantity,
        reason,
        createdBy,
        lowStockThreshold,
      ),
    );
    await this.emitLowStockTransitions([result.transition]);
    return { data: result.data };
  }

  async adjustStockInTransaction(
    tx: Prisma.TransactionClient,
    productId: number,
    targetQuantity: number,
    reason: string,
    createdBy: number | null,
    lowStockThreshold?: number,
  ) {
    await this.ensureInventory(tx, productId);
    await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
    const inventory = await tx.inventory.findUnique({ where: { productId } });
    if (!inventory)
      throw new ConflictException(
        `Inventory for product ID ${productId} not found`,
      );
    if (targetQuantity < inventory.reservedQuantity) {
      throw new ConflictException(
        'Adjustment cannot reduce physical stock below reserved stock',
      );
    }
    const updated = await tx.$queryRaw<
      Array<{ productId: number; reservedQuantity: number }>
    >`
      UPDATE "Inventory"
      SET "quantity" = ${targetQuantity},
          "lowStockThreshold" = COALESCE(${lowStockThreshold ?? null}::integer, "lowStockThreshold"),
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "productId" = ${productId}
        AND ${targetQuantity} >= "reservedQuantity"
      RETURNING "productId", "reservedQuantity"
    `;
    if (updated.length !== 1)
      throw new ConflictException('Stock adjustment conflicted');
    const mirroredAvailableQuantity =
      targetQuantity - updated[0].reservedQuantity;
    if (mirroredAvailableQuantity < 0) {
      throw new ConflictException(
        'Stock adjustment would create negative available stock',
      );
    }
    await tx.product.update({
      where: { id: productId },
      data: { stock: mirroredAvailableQuantity },
    });
    const movementQuantity = targetQuantity - inventory.quantity;
    const movement = await tx.stockMovement.create({
      data: {
        productId,
        type: StockMovementType.ADJUSTMENT,
        quantity: movementQuantity,
        reason,
        createdBy,
      },
    });
    const result = await this.findOneInTransaction(tx, productId);
    return {
      data: result.data,
      transition: {
        productId,
        movementId: movement.id,
        beforeIsLowStock:
          inventory.quantity - inventory.reservedQuantity <= inventory.lowStockThreshold,
        afterIsLowStock: result.data.isLowStock,
        availableQuantity: result.data.availableQuantity,
        lowStockThreshold: result.data.lowStockThreshold,
        productName: result.data.productName,
      },
    };
  }

  async reserveForOrder(
    tx: Prisma.TransactionClient,
    orderId: number,
    items: ReservationItem[],
    createdBy: number,
  ): Promise<LowStockTransition[]> {
    const transitions: LowStockTransition[] = [];
    for (const item of [...items].sort((a, b) => a.productId - b.productId)) {
      if (
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > MAX_STOCK
      ) {
        throw new BadRequestException(
          `Invalid quantity for product with ID ${item.productId}`,
        );
      }
      await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${item.productId} FOR UPDATE`;
      const product = await tx.product.findUnique({
        where: { id: item.productId },
        select: { isActive: true, deletedAt: true, stock: true },
      });
      if (!product || product.deletedAt)
        throw new NotFoundException(
          `Product with ID ${item.productId} not found`,
        );
      if (!product.isActive)
        throw new BadRequestException(
          `Product with ID ${item.productId} is inactive`,
        );
      await this.ensureInventory(tx, item.productId);
      const before = await tx.inventory.findUnique({
        where: { productId: item.productId },
        include: { product: { select: { name: true } } },
      });
      if (!before) {
        throw new ConflictException(
          `Inventory for product ID ${item.productId} not found`,
        );
      }
      const beforeAvailable = before.quantity - before.reservedQuantity;

      const existing = await tx.stockReservation.findUnique({
        where: { orderId_productId: { orderId, productId: item.productId } },
      });
      if (existing) throw new ConflictException('Duplicate stock reservation');

      const updated = await tx.$queryRaw<
        Array<{
          productId: number;
          quantity: number;
          reservedQuantity: number;
        }>
      >`
        UPDATE "Inventory"
        SET "reservedQuantity" = "reservedQuantity" + ${item.quantity},
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "productId" = ${item.productId}
          AND "quantity" - "reservedQuantity" >= ${item.quantity}
        RETURNING "productId", "quantity", "reservedQuantity"
      `;
      if (updated.length !== 1) {
        throw new BadRequestException(
          `Insufficient stock for product with ID ${item.productId}`,
        );
      }
      const synchronizedAvailable =
        updated[0].quantity - updated[0].reservedQuantity;
      await tx.product.update({
        where: { id: item.productId },
        data: { stock: synchronizedAvailable },
      });
      const reservation = await tx.stockReservation.create({
        data: {
          orderId,
          productId: item.productId,
          quantity: item.quantity,
          status: StockReservationStatus.RESERVED,
        },
      });
      const movement = await tx.stockMovement.create({
        data: {
          productId: item.productId,
          type: StockMovementType.RESERVATION,
          quantity: item.quantity,
          referenceId: reservation.id,
          reason: `Reserved for order ${orderId}`,
          createdBy,
        },
      });
      const afterAvailable =
        updated[0].quantity - updated[0].reservedQuantity;
      transitions.push({
        productId: item.productId,
        movementId: movement.id,
        beforeIsLowStock: beforeAvailable <= before.lowStockThreshold,
        afterIsLowStock: afterAvailable <= before.lowStockThreshold,
        availableQuantity: afterAvailable,
        lowStockThreshold: before.lowStockThreshold,
        productName: before.product.name,
      });
    }
    return transitions;
  }

  async releaseForOrder(
    tx: Prisma.TransactionClient,
    orderId: number,
    createdBy: number,
  ): Promise<number> {
    const reservations = await tx.stockReservation.findMany({
      where: { orderId, status: StockReservationStatus.RESERVED },
      orderBy: { productId: 'asc' },
    });
    let released = 0;
    for (const reservation of reservations) {
      const statusUpdated = await tx.stockReservation.updateMany({
        where: { id: reservation.id, status: StockReservationStatus.RESERVED },
        data: { status: StockReservationStatus.RELEASED },
      });
      if (statusUpdated.count !== 1) continue;
      await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${reservation.productId} FOR UPDATE`;
      const inventoryUpdated = await tx.$queryRaw<
        Array<{
          productId: number;
          quantity: number;
          reservedQuantity: number;
        }>
      >`
        UPDATE "Inventory"
        SET "reservedQuantity" = "reservedQuantity" - ${reservation.quantity},
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "productId" = ${reservation.productId}
          AND "reservedQuantity" >= ${reservation.quantity}
        RETURNING "productId", "quantity", "reservedQuantity"
      `;
      if (inventoryUpdated.length !== 1)
        throw new ConflictException('Cannot release stock reservation');
      await tx.product.update({
        where: { id: reservation.productId },
        data: {
          stock:
            inventoryUpdated[0].quantity - inventoryUpdated[0].reservedQuantity,
        },
      });
      await tx.stockMovement.create({
        data: {
          productId: reservation.productId,
          type: StockMovementType.RELEASE,
          quantity: reservation.quantity,
          referenceId: reservation.id,
          reason: `Released for order ${orderId}`,
          createdBy,
        },
      });
      released++;
    }
    return released;
  }

  async restockLegacyCancelledOrder(
    tx: Prisma.TransactionClient,
    orderId: number,
    items: ReservationItem[],
    createdBy: number,
  ): Promise<void> {
    const count = await tx.stockReservation.count({ where: { orderId } });
    if (count !== 0) return;
    for (const item of [...items].sort((a, b) => a.productId - b.productId)) {
      await this.ensureInventory(tx, item.productId);
      await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${item.productId} FOR UPDATE`;
      const updated = await tx.$queryRaw<Array<{ productId: number }>>`
        UPDATE "Inventory"
        SET "quantity" = "quantity" + ${item.quantity},
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "productId" = ${item.productId}
          AND "quantity" <= ${MAX_STOCK - item.quantity}
        RETURNING "productId"
      `;
      if (updated.length !== 1)
        throw new ConflictException('Legacy stock restoration overflow');
      await tx.product.update({
        where: { id: item.productId },
        data: { stock: { increment: item.quantity } },
      });
      await tx.stockMovement.create({
        data: {
          productId: item.productId,
          type: StockMovementType.RESTOCK,
          quantity: item.quantity,
          referenceId: orderId,
          reason: `Restored legacy deducted stock for cancelled order ${orderId}`,
          createdBy,
        },
      });
    }
  }

  async deductForOrder(
    tx: Prisma.TransactionClient,
    orderId: number,
    createdBy: number,
  ): Promise<LowStockTransition[]> {
    const transitions: LowStockTransition[] = [];
    const reservations = await tx.stockReservation.findMany({
      where: { orderId, status: StockReservationStatus.RESERVED },
      orderBy: { productId: 'asc' },
    });
    if (reservations.length === 0) {
      // Legacy orders created before inventory migration already had Product.stock
      // deducted at order creation, so they must not be deducted a second time.
      return transitions;
    }
    for (const reservation of reservations) {
      const statusUpdated = await tx.stockReservation.updateMany({
        where: { id: reservation.id, status: StockReservationStatus.RESERVED },
        data: { status: StockReservationStatus.DEDUCTED },
      });
      if (statusUpdated.count !== 1)
        throw new ConflictException('Stock reservation already processed');
      await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${reservation.productId} FOR UPDATE`;
      const inventoryUpdated = await tx.$queryRaw<Array<{ productId: number }>>`
        UPDATE "Inventory"
        SET "quantity" = "quantity" - ${reservation.quantity},
            "reservedQuantity" = "reservedQuantity" - ${reservation.quantity},
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "productId" = ${reservation.productId}
          AND "quantity" >= ${reservation.quantity}
          AND "reservedQuantity" >= ${reservation.quantity}
        RETURNING "productId"
      `;
      if (inventoryUpdated.length !== 1)
        throw new ConflictException('Cannot deduct stock reservation');
      await tx.stockMovement.create({
        data: {
          productId: reservation.productId,
          type: StockMovementType.DEDUCTION,
          quantity: reservation.quantity,
          referenceId: reservation.id,
          reason: `Deducted for shipped order ${orderId}`,
          createdBy,
        },
      });
    }
    return transitions;
  }

  async getMovements(productId: number, page = 1, limit = 10) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { id: true },
    });
    if (!product) {
      throw new NotFoundException(`Product with ID ${productId} not found`);
    }
    const [data, total] = await this.prisma.$transaction(async (tx) => {
      const data = await tx.stockMovement.findMany({
        where: { productId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      });
      const total = await tx.stockMovement.count({ where: { productId } });
      return [data, total] as const;
    });
    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async emitLowStockTransitions(
    transitions: LowStockTransition[],
  ): Promise<void> {
    for (const transition of transitions) {
      if (!transition.beforeIsLowStock && transition.afterIsLowStock) {
        await this.emitLowStockEvent({
          productId: transition.productId,
          movementId: transition.movementId,
          productName: transition.productName,
          availableQuantity: transition.availableQuantity,
          lowStockThreshold: transition.lowStockThreshold,
        });
      }
    }
  }

  private async emitLowStockEvent(
    event: LowStockNotificationEvent,
  ): Promise<void> {
    if (!this.eventEmitter) return;
    try {
      await this.eventEmitter.emitAsync(
        NOTIFICATION_EVENTS.LOW_STOCK,
        event,
      );
    } catch (error: unknown) {
      this.logger.error(
        `Low-stock notification failed for product ${event.productId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async findOneInTransaction(
    tx: Prisma.TransactionClient,
    productId: number,
  ) {
    const row = await tx.inventory.findUnique({
      where: { productId },
      include: { product: { select: { name: true, sku: true } } },
    });
    if (!row)
      throw new NotFoundException(
        `Inventory for product ID ${productId} not found`,
      );
    const availableQuantity = row.quantity - row.reservedQuantity;
    return {
      data: {
        productId: row.productId,
        productName: row.product.name,
        sku: row.product.sku,
        quantity: row.quantity,
        reservedQuantity: row.reservedQuantity,
        availableQuantity,
        lowStockThreshold: row.lowStockThreshold,
        isLowStock: availableQuantity <= row.lowStockThreshold,
        updatedAt: row.updatedAt,
      },
    };
  }
}
