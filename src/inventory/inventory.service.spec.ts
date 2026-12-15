import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from './inventory.service.js';

describe('InventoryService', () => {
  const tx = {
    inventory: { findUnique: vi.fn(), create: vi.fn(), findMany: vi.fn() },
    product: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    stockMovement: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    stockReservation: {
      findUnique: vi.fn(),
      create: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
    },
    $queryRaw: vi.fn(),
  };
  const prisma = {
    inventory: { findUnique: vi.fn(), findMany: vi.fn() },
    stockMovement: { findMany: vi.fn(), count: vi.fn() },
    $transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)),
  };
  let service: InventoryService;

  beforeEach(async () => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(async (callback) => callback(tx));
    tx.product.update.mockResolvedValue({});
    tx.product.updateMany.mockResolvedValue({ count: 1 });
    tx.stockReservation.updateMany.mockResolvedValue({ count: 1 });
    tx.stockReservation.findUnique.mockResolvedValue(null);
    tx.stockReservation.findMany.mockResolvedValue([]);
    tx.$queryRaw.mockResolvedValue([{ productId: 1 }]);
    const module = await Test.createTestingModule({
      providers: [InventoryService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = module.get(InventoryService);
  });

  it('returns inventory details with available quantity and low-stock state', async () => {
    prisma.inventory.findUnique.mockResolvedValue({
      productId: 1,
      quantity: 4,
      reservedQuantity: 2,
      lowStockThreshold: 5,
      updatedAt: new Date(),
      product: { name: 'Shoes', sku: 'SHOE-1' },
    });
    await expect(service.findOne(1)).resolves.toMatchObject({
      data: {
        productId: 1,
        quantity: 4,
        reservedQuantity: 2,
        availableQuantity: 2,
        isLowStock: true,
      },
    });
  });

  it('returns 404 when inventory is missing', async () => {
    prisma.inventory.findUnique.mockResolvedValue(null);
    await expect(service.findOne(999)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('restocks inventory and records a movement transactionally', async () => {
    tx.inventory.findUnique.mockResolvedValue({
      productId: 1,
      quantity: 10,
      reservedQuantity: 2,
      lowStockThreshold: 5,
      updatedAt: new Date(),
      product: { name: 'Shoes', sku: 'SHOE-1' },
    });
    await service.restock(1, 5, 99);
    expect(tx.product.update).toHaveBeenCalled();
    expect(tx.stockMovement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ type: 'RESTOCK', quantity: 5, createdBy: 99 }),
      }),
    );
  });

  it('rejects an adjustment below reserved stock', async () => {
    tx.inventory.findUnique.mockResolvedValue({
      productId: 1,
      quantity: 10,
      reservedQuantity: 8,
    });
    await expect(
      service.adjustStock(1, 7, 'Cycle count', 99),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects insufficient stock during reservation', async () => {
    tx.product.findUnique.mockResolvedValue({
      isActive: true,
      deletedAt: null,
      stock: 1,
    });
    tx.inventory.findUnique.mockResolvedValue({
      productId: 1,
      quantity: 1,
      reservedQuantity: 1,
    });
    tx.$queryRaw.mockResolvedValue([]);
    await expect(
      service.reserveForOrder(tx as never, 8, [{ productId: 1, quantity: 1 }], 42),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects duplicate reservation requests', async () => {
    tx.product.findUnique.mockResolvedValue({
      isActive: true,
      deletedAt: null,
      stock: 5,
    });
    tx.inventory.findUnique.mockResolvedValue({
      productId: 1,
      quantity: 5,
      reservedQuantity: 0,
    });
    tx.stockReservation.findUnique.mockResolvedValue({ id: 12 });
    await expect(
      service.reserveForOrder(tx as never, 8, [{ productId: 1, quantity: 1 }], 42),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('releases and deducts a reservation exactly once', async () => {
    const reservation = { id: 12, productId: 1, quantity: 2, status: 'RESERVED' };
    tx.stockReservation.findMany.mockResolvedValue([reservation]);
    await service.releaseForOrder(tx as never, 8, 99);
    expect(tx.stockReservation.updateMany).toHaveBeenCalled();
    await service.deductForOrder(tx as never, 8, 99);
    expect(tx.stockMovement.create).toHaveBeenCalledTimes(2);
  });
});
