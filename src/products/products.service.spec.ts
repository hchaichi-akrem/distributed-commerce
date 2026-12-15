
import { Test, TestingModule } from '@nestjs/testing';
import {
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';
import { QueryProductsDto } from './dto/query-products.dto.js';
import { ProductsService } from './products.service.js';

describe('ProductsService', () => {
  let service: ProductsService;
  let module: TestingModule;

  const product = {
    id: 1,
    name: 'Running Shoes',
    description: 'Sport shoes',
    sku: 'SHOE-001',
    price: 120,
    stock: 10,
    isActive: true,
  };

  const prisma = {
    category: {
      findUnique: vi.fn(),
    },
    product: {
      findMany: vi.fn(),
      count: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  };

  beforeEach(async () => {
    vi.resetAllMocks();

    module = await Test.createTestingModule({
      providers: [
        ProductsService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<ProductsService>(ProductsService);
  });

  afterEach(async () => {
    await module.close();
  });

  // FIND ALL
  describe('findAll', () => {
    it('should return products with pagination and filters', async () => {
      prisma.product.findMany.mockResolvedValue([product]);
      prisma.product.count.mockResolvedValue(1);

      const result = await service.findAll({
        search: 'shoe',
        isActive: false,
        minPrice: 10,
        maxPrice: 30,
        page: 2,
        limit: 5,
        sortBy: 'price',
        order: 'asc',
      });

      const where = {
        deletedAt: null,
        name: { contains: 'shoe', mode: 'insensitive' },
        isActive: false,
        price: { gte: 10, lte: 30 },
      };

      expect(prisma.product.findMany).toHaveBeenCalledWith({
        where,
        skip: 5,
        take: 5,
        orderBy: { price: 'asc' },
        include: { category: true },
      });

      expect(prisma.product.count).toHaveBeenCalledWith({ where });

      expect(result).toEqual({
        data: [product],
        meta: {
          total: 1,
          page: 2,
          limit: 5,
          totalPages: 1,
        },
      });
    });

    it('should return an empty list when no products exist', async () => {
      prisma.product.findMany.mockResolvedValue([]);
      prisma.product.count.mockResolvedValue(0);

      const result = await service.findAll(new QueryProductsDto());

      expect(result.data).toEqual([]);
      expect(result.meta.total).toBe(0);
      expect(prisma.product.count).toHaveBeenCalledWith({
        where: { deletedAt: null },
      });
    });
  });

  // FIND ONE
  describe('findOne', () => {
    it('should return a product by ID', async () => {
      prisma.product.findFirst.mockResolvedValue(product);

      await expect(service.findOne(1)).resolves.toEqual({ data: product });

      expect(prisma.product.findFirst).toHaveBeenCalledWith({
        where: { id: 1, deletedAt: null },
        include: { category: true },
      });
    });

    it('should throw NotFoundException when product does not exist', async () => {
      prisma.product.findFirst.mockResolvedValue(null);

      await expect(service.findOne(999)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  // CREATE
  describe('create', () => {
    it('should create a product', async () => {
      prisma.category.findUnique.mockResolvedValue({ id: 1 });
      prisma.product.create.mockResolvedValue(product);

      const dto = {
        name: 'Running Shoes',
        description: 'Sport shoes',
        sku: 'SHOE-001',
        price: 120,
        stock: 10,
        categoryId: 1,
      };

      await expect(service.create(dto)).resolves.toEqual({ data: product });

      expect(prisma.category.findUnique).toHaveBeenCalledWith({ where: { id: 1 } });
      expect(prisma.product.create).toHaveBeenCalledWith({
        data: dto,
        include: { category: true },
      });
    });

    it('should throw ConflictException when SKU already exists', async () => {
      prisma.product.findUnique.mockResolvedValue(product);

      const dto = {
        name: 'Another Shoe',
        sku: 'SHOE-001',
        price: 150,
        stock: 5,
        categoryId: 1,
      };

      await expect(service.create(dto)).rejects.toBeInstanceOf(
        ConflictException,
      );

      expect(prisma.product.create).not.toHaveBeenCalled();
    });

    it('should reject a nonexistent category', async () => {
      prisma.category.findUnique.mockResolvedValue(null);

      await expect(service.create({
        name: 'Running Shoes',
        price: 120,
        stock: 10,
        categoryId: 999,
      })).rejects.toBeInstanceOf(NotFoundException);

      expect(prisma.product.create).not.toHaveBeenCalled();
    });
  });

  // UPDATE
  describe('update', () => {
    it('should update an existing product', async () => {
      prisma.product.findFirst.mockResolvedValue(product);
      prisma.product.update.mockResolvedValue({
        ...product,
        name: 'Updated Shoes',
      });

      const dto = { name: 'Updated Shoes' };

      const result = await service.update(1, dto);

      expect(result.data.name).toBe('Updated Shoes');

      expect(prisma.product.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: dto,
        include: { category: true },
      });
    });

    it('updates stock when the value has not changed since it was read', async () => {
      prisma.product.findFirst.mockResolvedValue(product);
      prisma.product.update.mockResolvedValue({ ...product, stock: 15 });

      await expect(service.update(1, { stock: 15 })).resolves.toEqual({
        data: { ...product, stock: 15 },
      });
      expect(prisma.product.update).toHaveBeenCalledWith({
        where: { id: 1, stock: 10 },
        data: { stock: 15 },
        include: { category: true },
      });
    });

    it('should throw NotFoundException when product does not exist', async () => {
      prisma.product.findFirst.mockResolvedValue(null);

      await expect(
        service.update(999, { name: 'Updated Shoes' }),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(prisma.product.update).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when another product uses the SKU', async () => {
      prisma.product.findFirst.mockResolvedValue(product);
      prisma.product.findUnique.mockResolvedValue({
        ...product,
        id: 2,
      });

      await expect(
        service.update(1, { sku: 'SHOE-002' }),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(prisma.product.update).not.toHaveBeenCalled();
    });
  });

  // REMOVE
  describe('remove', () => {
    it('should soft-delete an existing product', async () => {
      const deleted = { ...product, deletedAt: new Date() };
      prisma.product.findFirst.mockResolvedValue(product);
      prisma.product.update.mockResolvedValue(deleted);

      await expect(service.remove(1)).resolves.toEqual({ data: deleted });

      expect(prisma.product.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: { deletedAt: expect.any(Date) },
      });
      expect(prisma.product.delete).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when product does not exist', async () => {
      prisma.product.findFirst.mockResolvedValue(null);

      await expect(service.remove(999)).rejects.toBeInstanceOf(
        NotFoundException,
      );

      expect(prisma.product.update).not.toHaveBeenCalled();
      expect(prisma.product.delete).not.toHaveBeenCalled();
    });
  });
});
