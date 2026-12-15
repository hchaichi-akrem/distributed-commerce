import {
  Injectable,
  NotFoundException,
  ConflictException,
  Optional,
} from '@nestjs/common';
import { CreateProductDto } from './dto/create-product.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueryProductsDto } from './dto/query-products.dto.js';
import { Prisma } from '../generated/prisma/client.js';
import { InventoryService } from '../inventory/inventory.service.js';

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly inventoryService?: InventoryService,
  ) {}

  async findAll(query: QueryProductsDto) {
    const {
      search,
      isActive,
      minPrice,
      maxPrice,
      categoryId,
      page = 1,
      limit = 10,
      sortBy = 'createdAt',
      order = 'desc',
    } = query;

    const where = {
      deletedAt: null,
      ...(search && {
        name: { contains: search, mode: 'insensitive' as const },
      }),
      ...(isActive !== undefined && { isActive }),
      ...(categoryId !== undefined && { categoryId }),
      ...((minPrice !== undefined || maxPrice !== undefined) && {
        price: {
          ...(minPrice !== undefined && { gte: minPrice }),
          ...(maxPrice !== undefined && { lte: maxPrice }),
        },
      }),
    };

    const [data, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: {
          [sortBy]: order,
        },
        include: {
          category: true,
        },
      }),
      this.prisma.product.count({ where }),
    ]);

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: number) {
    const product = await this.prisma.product.findFirst({
      where: {
        id,
        deletedAt: null,
      },
      include: {
        category: true,
      },
    });

    if (!product) {
      throw new NotFoundException(`Product with ID ${id} not found`);
    }

    return {
      data: product,
    };
  }

  async create(createProductDto: CreateProductDto) {
    if (createProductDto.sku) {
      const existingProduct = await this.prisma.product.findUnique({
        where: {
          sku: createProductDto.sku,
        },
      });

      if (existingProduct) {
        throw new ConflictException(
          `Product with SKU ${createProductDto.sku} already exists`,
        );
      }
    }

    const category = await this.prisma.category.findUnique({
      where: {
        id: createProductDto.categoryId,
      },
    });

    if (!category) {
      throw new NotFoundException(
        `Category with ID ${createProductDto.categoryId} not found`,
      );
    }

    let product;
    if (this.inventoryService && typeof this.prisma.$transaction === 'function') {
      product = await this.prisma.$transaction(async (tx) => {
        const created = await tx.product.create({
          data: createProductDto,
          include: { category: true },
        });
        await this.inventoryService!.initializeProduct(
          tx,
          created.id,
          createProductDto.stock,
        );
        return created;
      });
    } else {
      product = await this.prisma.product.create({
        data: createProductDto,
        include: { category: true },
      });
    }

    return {
      data: product,
    };
  }

  async update(id: number, updateProductDto: UpdateProductDto) {
    const { data: currentProduct } = await this.findOne(id);

    if (updateProductDto.sku) {
      const existingProduct = await this.prisma.product.findUnique({
        where: {
          sku: updateProductDto.sku,
        },
      });

      if (existingProduct && existingProduct.id !== id) {
        throw new ConflictException(
          `Product with SKU ${updateProductDto.sku} already exists`,
        );
      }
    }

    if (updateProductDto.categoryId !== undefined) {
      const category = await this.prisma.category.findUnique({
        where: {
          id: updateProductDto.categoryId,
        },
      });

      if (!category) {
        throw new NotFoundException(
          `Category with ID ${updateProductDto.categoryId} not found`,
        );
      }
    }

    let product;
    try {
      if (
        this.inventoryService &&
        typeof this.prisma.$transaction === 'function' &&
        updateProductDto.stock !== undefined
      ) {
        const { stock, ...productData } = updateProductDto;
        const updated = await this.prisma.$transaction(async (tx) => {
          await tx.product.update({
            where: { id },
            data: productData,
            include: { category: true },
          });
          const inventory = await tx.inventory.findUnique({
            where: { productId: id },
            select: { reservedQuantity: true },
          });
          if (!inventory) {
            throw new NotFoundException(
              `Inventory for product ID ${id} not found`,
            );
          }
          if (stock < 0 || stock > 2147483647 - inventory.reservedQuantity) {
            throw new ConflictException(
              'Product stock exceeds the supported inventory range',
            );
          }
          const inventoryUpdate = await this.inventoryService!.adjustStockInTransaction(
            tx,
            id,
            stock + inventory.reservedQuantity,
            'Stock synchronized from product update',
            null,
          );
          return {
            product: await tx.product.findUniqueOrThrow({
              where: { id },
              include: { category: true },
            }),
            transition: inventoryUpdate.transition,
          };
        });
        product = updated.product;
        await this.inventoryService.emitLowStockTransitions([updated.transition]);
      } else if (this.inventoryService) {
        product = await this.prisma.product.update({
          where: { id },
          data: updateProductDto,
          include: { category: true },
        });
      } else {
        product = await this.prisma.product.update({
          where: {
            id,
            ...(updateProductDto.stock !== undefined && {
              stock: currentProduct.stock,
            }),
          },
          data: updateProductDto,
          include: { category: true },
        });
      }
    } catch (error) {
      if (
        updateProductDto.stock !== undefined &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new ConflictException(
          'Product stock changed concurrently; reload the product and retry',
        );
      }
      throw error;
    }

    return {
      data: product,
    };
  }

  async remove(id: number) {
    await this.findOne(id);

    const product = await this.prisma.product.update({
      where: { id },
      data: {
        deletedAt: new Date(),
      },
    });

    return {
      data: product,
    };
  }

  async restore(id: number) {
    const deletedProduct = await this.prisma.product.findFirst({
      where: {
        id,
        deletedAt: {
          not: null,
        },
      },
    });

    if (!deletedProduct) {
      throw new NotFoundException(`Deleted product with ID ${id} not found`);
    }

    const product = await this.prisma.product.update({
      where: { id },
      data: {
        deletedAt: null,
      },
      include: {
        category: true,
      },
    });

    return {
      data: product,
    };
  }
}
