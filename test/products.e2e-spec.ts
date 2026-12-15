import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { App } from 'supertest/types.js';

import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrismaExceptionFilter } from '../src/prisma/prisma-exception.filter.js';

describe('Products API (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;

  const product = {
    id: 1,
    name: 'Running Shoes',
    description: 'Sport shoes',
    sku: 'SHOE-001',
    price: 120,
    stock: 10,
    isActive: true,
  };

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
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
    vi.stubEnv('JWT_SECRET', 'products-e2e-test-secret');
    prismaMock.user.findUnique.mockImplementation(
      (args: { where: { id: number } }) => ({
        id: args.where.id,
        email: 'admin@example.com',
        role: 'ADMIN',
        isActive: true,
      }),
    );

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();

    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
      }),
    );

    app.useGlobalFilters(new PrismaExceptionFilter());

    await app.init();
    adminToken = await moduleFixture
      .get(JwtService)
      .signAsync(
        { sub: 1, email: 'admin@example.com', role: 'ADMIN' },
        { secret: process.env.JWT_SECRET },
      );
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  describe('GET /products', () => {
    it('should return all products', async () => {
      prismaMock.product.findMany.mockResolvedValue([product]);
      prismaMock.product.count.mockResolvedValue(1);

      const response = await request(app.getHttpServer())
        .get('/products')
        .expect(200);

      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0].name).toBe('Running Shoes');
      expect(response.body.meta.total).toBe(1);
    });

    it('should apply query filters and pagination', async () => {
      prismaMock.product.findMany.mockResolvedValue([product]);
      prismaMock.product.count.mockResolvedValue(1);

      await request(app.getHttpServer())
        .get(
          '/products?search=shoe&isActive=false&minPrice=10&maxPrice=30&page=2&limit=5&sortBy=price&order=asc',
        )
        .expect(200);

      expect(prismaMock.product.findMany).toHaveBeenCalledWith({
        where: {
          deletedAt: null,
          name: { contains: 'shoe', mode: 'insensitive' },
          isActive: false,
          price: { gte: 10, lte: 30 },
        },
        skip: 5,
        take: 5,
        orderBy: { price: 'asc' },
        include: { category: true },
      });
    });
  });

  describe('GET /products/:id', () => {
    it('should return a product by ID', async () => {
      prismaMock.product.findFirst.mockResolvedValue(product);

      const response = await request(app.getHttpServer())
        .get('/products/1')
        .expect(200);

      expect(response.body.data.id).toBe(1);
      expect(response.body.data.name).toBe('Running Shoes');
      expect(prismaMock.product.findFirst).toHaveBeenCalledWith({
        where: { id: 1, deletedAt: null },
        include: { category: true },
      });
    });

    it('should return 404 when product does not exist', async () => {
      prismaMock.product.findFirst.mockResolvedValue(null);

      await request(app.getHttpServer()).get('/products/999').expect(404);
    });
  });

  describe('POST /products', () => {
    it('should create a product', async () => {
      prismaMock.product.findUnique.mockResolvedValue(null);
      prismaMock.category.findUnique.mockResolvedValue({ id: 1 });
      prismaMock.product.create.mockResolvedValue(product);

      const response = await request(app.getHttpServer())
        .post('/products')
        .auth(adminToken, { type: 'bearer' })
        .send({
          name: 'Running Shoes',
          description: 'Sport shoes',
          sku: 'SHOE-001',
          price: 120,
          stock: 10,
          categoryId: 1,
        })
        .expect(201);

      expect(response.body.data.name).toBe('Running Shoes');
      expect(prismaMock.product.create).toHaveBeenCalled();
    });

    it('should reject a product without a category', async () => {
      await request(app.getHttpServer())
        .post('/products')
        .auth(adminToken, { type: 'bearer' })
        .send({ name: 'Running Shoes', price: 120, stock: 10 })
        .expect(400);

      expect(prismaMock.product.create).not.toHaveBeenCalled();
    });

    it('should reject invalid product data', async () => {
      await request(app.getHttpServer())
        .post('/products')
        .auth(adminToken, { type: 'bearer' })
        .send({
          name: 123,
          price: 'invalid',
          stock: -1,
        })
        .expect(400);

      expect(prismaMock.product.create).not.toHaveBeenCalled();
    });

    it('should return 409 when SKU already exists', async () => {
      prismaMock.product.findUnique.mockResolvedValue(product);

      const response = await request(app.getHttpServer())
        .post('/products')
        .auth(adminToken, { type: 'bearer' })
        .send({
          name: 'Another Shoe',
          sku: 'SHOE-001',
          price: 150,
          stock: 5,
          categoryId: 1,
        })
        .expect(409);

      expect(response.body.statusCode).toBe(409);
      expect(prismaMock.product.create).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /products/:id', () => {
    it('should update an existing product', async () => {
      prismaMock.product.findFirst.mockResolvedValue(product);
      prismaMock.product.update.mockResolvedValue({
        ...product,
        name: 'Updated Shoes',
      });

      const response = await request(app.getHttpServer())
        .patch('/products/1')
        .auth(adminToken, { type: 'bearer' })
        .send({ name: 'Updated Shoes' })
        .expect(200);

      expect(response.body.data.name).toBe('Updated Shoes');
      expect(prismaMock.product.update).toHaveBeenCalled();
    });
  });

  describe('DELETE /products/:id', () => {
    it('should soft-delete an existing product', async () => {
      const deletedAt = new Date();
      prismaMock.product.findFirst.mockResolvedValue(product);
      prismaMock.product.update.mockResolvedValue({ ...product, deletedAt });

      const response = await request(app.getHttpServer())
        .delete('/products/1')
        .auth(adminToken, { type: 'bearer' })
        .expect(200);

      expect(response.body.data.id).toBe(1);
      expect(response.body.data.deletedAt).toBe(deletedAt.toISOString());
      expect(prismaMock.product.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: { deletedAt: expect.any(Date) },
      });
      expect(prismaMock.product.delete).not.toHaveBeenCalled();
    });
  });
});
