import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import type {
  OpenAPIObject,
  OperationObject,
  RequestBodyObject,
  ResponseObject,
} from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import request from 'supertest';
import { AppModule } from '../../app.module.js';
import { AuthService } from '../../auth/auth.service.js';
import { ProductsService } from '../../products/products.service.js';
import { CategoriesService } from '../../categories/categories.service.js';
import { UsersService } from '../../users/users.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PrismaExceptionFilter } from '../../prisma/prisma-exception.filter.js';
import { Prisma } from '../../generated/prisma/client.js';
import { RegisterDto } from '../../auth/dto/register.dto.js';
import { LoginDto } from '../../auth/dto/login.dto.js';
import { ChangePasswordDto } from '../../auth/dto/change-password.dto.js';
import { RefreshTokenDto } from '../../auth/dto/refresh-token.dto.js';
import { ForgotPasswordDto } from '../../auth/dto/forgot-password.dto.js';
import { ResetPasswordDto } from '../../auth/dto/reset-password.dto.js';
import { CreateProductDto } from '../../products/dto/create-product.dto.js';
import { UpdateProductDto } from '../../products/dto/update-product.dto.js';
import { CreateCategoryDto } from '../../categories/dto/create-category.dto.js';
import { UpdateCategoryDto } from '../../categories/dto/update-category.dto.js';
import { UpdateUserDto } from '../../users/dto/update-user.dto.js';
import { ChangeUserRoleDto } from '../../users/dto/change-user-role.dto.js';
import { UpdateUserStatusDto } from '../../users/dto/update-user-status.dto.js';
import { CreateOrderDto } from '../../orders/dto/create-order.dto.js';
import { UpdateOrderStatusDto } from '../../orders/dto/update-order-status.dto.js';
import { CreatePaymentDto } from '../../payments/dto/create-payment.dto.js';
import { RestockDto } from '../../inventory/dto/restock.dto.js';
import { AdjustStockDto } from '../../inventory/dto/adjust-stock.dto.js';
import { CreateShipmentDto } from '../../shipping/dto/create-shipment.dto.js';
import { UpdateShipmentDto } from '../../shipping/dto/update-shipment.dto.js';
import { UpdateShipmentStatusDto } from '../../shipping/dto/update-shipment-status.dto.js';
import { createSwaggerDocument, setupSwagger } from './swagger.config.js';

describe('Swagger document and authentication boundary', () => {
  let app: INestApplication;
  let document: OpenAPIObject;
  let customerToken: string;
  let adminToken: string;
  const product = { data: { id: 1, name: 'Running Shoes' } };
  const products = {
    findAll: vi.fn().mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 10, totalPages: 0 },
    }),
    findOne: vi.fn().mockResolvedValue(product),
    create: vi.fn().mockResolvedValue(product),
  };
  const auth = { login: vi.fn() };
  const prismaMock = {
    user: {
      findUnique: vi.fn((args: { where: { id: number } }) => ({
        id: args.where.id,
        email:
          args.where.id === 2 ? 'admin@example.com' : 'customer@example.com',
        role: args.where.id === 2 ? 'ADMIN' : 'CUSTOMER',
        isActive: true,
      })),
    },
  };

  beforeAll(async () => {
    vi.stubEnv('JWT_SECRET', 'swagger-test-only-secret');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .overrideProvider(AuthService)
      .useValue(auth)
      .overrideProvider(ProductsService)
      .useValue(products)
      .overrideProvider(CategoriesService)
      .useValue({
        findAll: vi.fn().mockResolvedValue({ data: [] }),
        findOne: vi.fn().mockResolvedValue({ data: { id: 1 } }),
      })
      .overrideProvider(UsersService)
      .useValue({
        findOne: vi
          .fn()
          .mockResolvedValue({ data: { id: 1, role: 'CUSTOMER' } }),
        findProfile: vi
          .fn()
          .mockResolvedValue({ data: { id: 1, role: 'CUSTOMER' } }),
        updateOwnProfile: vi.fn().mockResolvedValue({ data: { id: 1 } }),
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    app.useGlobalFilters(new PrismaExceptionFilter());
    setupSwagger(app);
    await app.init();
    document = createSwaggerDocument(app);
    const jwt = module.get(JwtService);
    customerToken = await jwt.signAsync(
      { sub: 1, email: 'customer@example.com', role: 'CUSTOMER' },
      { secret: process.env.JWT_SECRET },
    );
    adminToken = await jwt.signAsync(
      { sub: 2, email: 'admin@example.com', role: 'ADMIN' },
      { secret: process.env.JWT_SECRET },
    );
    auth.login.mockResolvedValue({
      data: {
        accessToken: customerToken,
        refreshToken: 'a'.repeat(128),
        tokenType: 'Bearer',
      },
    });
  });

  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  function operation(
    path: string,
    method: 'get' | 'post' | 'patch' | 'delete',
  ): OperationObject {
    const result = document.paths[path]?.[method];
    if (!result) throw new Error(`Missing ${method} ${path}`);
    return result;
  }

  it('uses global HTTP bearer security and overrides only actual public routes', () => {
    expect(document.security).toEqual([{ bearer: [] }]);
    expect(document.components?.securitySchemes?.bearer).toMatchObject({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
    });
    const publicOperations = [
      'AuthController_register',
      'AuthController_login',
      'AuthController_forgotPassword',
      'AuthController_resetPassword',
      'ProductsController_findAll',
      'ProductsController_findOne',
      'CategoriesController_findAll',
      'CategoriesController_findOne',
      'ShippingController_track',
    ];
    for (const path of Object.values(document.paths)) {
      for (const method of ['get', 'post', 'patch', 'delete'] as const) {
        const endpoint = path[method];
        if (!endpoint) continue;
        expect(endpoint.summary).toBeTruthy();
        expect(endpoint.tags).toHaveLength(1);
        if (publicOperations.includes(endpoint.operationId!)) {
          expect(endpoint.security).toEqual([]);
        } else {
          expect(endpoint.security).toBeUndefined();
          expect(endpoint.responses['401']).toBeDefined();
        }
      }
    }
    for (const path of ['/products', '/categories']) {
      expect(operation(path, 'post').description).toContain(
        'Required role: ADMIN',
      );
      expect(operation(path, 'post').responses['403']).toBeDefined();
    }
  });

  it('produces valid meaningful examples for every body, including partial updates', async () => {
    const dtos = {
      RegisterDto,
      LoginDto,
      ChangePasswordDto,
      RefreshTokenDto,
      ForgotPasswordDto,
      ResetPasswordDto,
      CreateProductDto,
      UpdateProductDto,
      CreateCategoryDto,
      UpdateCategoryDto,
      UpdateUserDto,
      ChangeUserRoleDto,
      UpdateUserStatusDto,
      CreateOrderDto,
      UpdateOrderStatusDto,
      CreatePaymentDto,
      RestockDto,
      AdjustStockDto,
      CreateShipmentDto,
      UpdateShipmentDto,
      UpdateShipmentStatusDto,
    };
    let bodies = 0;
    for (const path of Object.values(document.paths)) {
      for (const method of ['post', 'patch'] as const) {
        const body = path[method]?.requestBody;
        if (!body || '$ref' in body) continue;
        bodies++;
        const media = body.content['application/json'];
        const schema = media.schema;
        if (!schema || !('$ref' in schema))
          throw new Error('Expected request DTO reference');
        const name = schema.$ref.split('/').at(-1)!;
        const dto = dtos[name as keyof typeof dtos];
        expect(dto, name).toBeDefined();
        expect(media.example, name).toBeTruthy();
        const instance = plainToInstance<object, unknown>(dto, media.example);
        expect(
          await validate(instance, {
            whitelist: true,
            forbidNonWhitelisted: true,
          }),
          name,
        ).toEqual([]);
      }
    }
    expect(bodies).toBe(23);
    const loginBody = operation('/auth/login', 'post')
      .requestBody as RequestBodyObject;
    expect(loginBody.content['application/json'].example).toEqual({
      email: 'customer@example.com',
      password: 'Password123!',
    });
    const updateSchema = document.components?.schemas?.UpdateProductDto;
    expect(
      updateSchema && !('$ref' in updateSchema) && updateSchema.required,
    ).toBeUndefined();
    const price = document.components?.schemas?.CreateProductDto;
    expect(
      price && !('$ref' in price) && price.properties?.price,
    ).toMatchObject({ minimum: 0, exclusiveMinimum: true });
    expect(
      await validate(
        plainToInstance(CreateProductDto, {
          name: 'Low-price item',
          price: 0.5,
          stock: 1,
          categoryId: 1,
        }),
      ),
    ).toEqual([]);
  });

  it('documents actual response shapes, filters, and errors without sensitive fields', () => {
    const login = operation('/auth/login', 'post').responses[
      '200'
    ] as ResponseObject;
    expect(login.content?.['application/json'].example).toEqual({
      data: {
        accessToken: 'example-access-token',
        refreshToken: 'example-refresh-token',
        tokenType: 'Bearer',
      },
    });
    const list = operation('/products', 'get');
    expect(
      list.parameters
        ?.map((parameter) => ('$ref' in parameter ? '' : parameter.name))
        .sort(),
    ).toEqual([
      'categoryId',
      'isActive',
      'limit',
      'maxPrice',
      'minPrice',
      'order',
      'page',
      'search',
      'sortBy',
    ]);
    const response = list.responses['200'] as ResponseObject;
    expect(response.content?.['application/json'].example).toMatchObject({
      data: [{ price: '120', category: { id: 1 } }],
      meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
    });
    const forbidden = operation('/products', 'post').responses[
      '403'
    ] as ResponseObject;
    expect(forbidden.content?.['application/json'].examples?.http).toEqual({
      value: {
        message: 'You do not have permission to access this resource',
        error: 'Forbidden',
        statusCode: 403,
      },
    });
    for (const item of Object.values(document.paths)) {
      for (const method of ['get', 'post', 'patch', 'delete'] as const) {
        for (const [status, result] of Object.entries(
          item[method]?.responses ?? {},
        )) {
          if (!result || '$ref' in result) continue;
          const media = Object.values(result.content ?? {})[0];
          expect(media?.schema, status).toBeDefined();
          expect(
            media?.example !== undefined || media?.examples !== undefined,
            status,
          ).toBe(true);
          expect(JSON.stringify(media)).not.toMatch(
            /passwordHash|tokenHash|resetTokenHash/,
          );
        }
      }
    }
    expect(document.components?.schemas?.UserResponseDto).not.toHaveProperty(
      'properties.password',
    );
  });

  it('serves UI and JSON and preserves public, JWT, and ADMIN behavior', async () => {
    await request(app.getHttpServer()).get('/api/docs').expect(200);
    const json = await request(app.getHttpServer())
      .get('/api/docs-json')
      .expect(200);
    expect(json.body).toEqual(document);
    for (const path of [
      '/products',
      '/products/1',
      '/categories',
      '/categories/1',
    ]) {
      await request(app.getHttpServer()).get(path).expect(200);
    }
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'customer@example.com', password: 'Password123!' })
      .expect(200);
    await request(app.getHttpServer()).get('/users/me').expect(401);
    await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${login.body.data.accessToken}`)
      .expect(200);
    for (const path of ['/auth/refresh', '/auth/logout']) {
      await request(app.getHttpServer())
        .post(path)
        .send({ refreshToken: 'a'.repeat(128) })
        .expect(401);
    }
    const body = {
      name: 'Running Shoes',
      price: 120,
      stock: 10,
      categoryId: 1,
    };
    await request(app.getHttpServer()).post('/products').send(body).expect(401);
    const denied = await request(app.getHttpServer())
      .post('/products')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(body)
      .expect(403);
    expect(denied.body).toEqual({
      message: 'You do not have permission to access this resource',
      error: 'Forbidden',
      statusCode: 403,
    });
    await request(app.getHttpServer())
      .post('/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(body)
      .expect(201);
  });

  it('matches validation and Prisma error envelopes with the existing filter', async () => {
    const invalid = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'not-an-email', password: 'Password123!' })
      .expect(400);
    expect(invalid.body).toEqual({
      message: ['email must be an email'],
      error: 'Bad Request',
      statusCode: 400,
    });
    const invalidResponse = operation('/auth/login', 'post').responses[
      '400'
    ] as ResponseObject;
    expect(
      invalidResponse.content?.['application/json'].examples?.validation,
    ).toEqual({ value: invalid.body });
    products.findOne.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Missing record', {
        code: 'P2025',
        clientVersion: 'test',
      }),
    );
    const missing = await request(app.getHttpServer())
      .get('/products/1')
      .expect(404);
    const response = operation('/products/{id}', 'get').responses[
      '404'
    ] as ResponseObject;
    const example = response.content?.['application/json'].examples?.prisma;
    expect(example && !('$ref' in example) && example.value).toMatchObject({
      statusCode: missing.body.statusCode,
      error: missing.body.error,
      message: missing.body.message,
    });
    expect(missing.body.path).toBe('/products/1');
    expect(new Date(missing.body.timestamp).toISOString()).toBe(
      missing.body.timestamp,
    );
  });
});
