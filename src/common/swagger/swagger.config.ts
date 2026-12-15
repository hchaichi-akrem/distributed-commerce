import { type INestApplication } from '@nestjs/common';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import type {
  OperationObject,
  ReferenceObject,
  SchemaObject,
} from '@nestjs/swagger';
import { IS_PUBLIC_KEY } from '../../auth/decorators/public.decorator.js';
import { ROLES_KEY, type Role } from '../../auth/decorators/roles.decorator.js';
import { ErrorResponseDto } from './response.dto.js';

const methods = [
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'options',
  'head',
  'trace',
] as const;
const bearerScheme = 'bearer';

function schemaExample(
  schema: SchemaObject | ReferenceObject,
  document: OpenAPIObject,
  visited = new Set<string>(),
): unknown {
  if ('$ref' in schema) {
    if (visited.has(schema.$ref)) return undefined;
    const target =
      document.components?.schemas?.[schema.$ref.split('/').at(-1)!];
    if (!target) throw new Error(`Unresolved Swagger schema: ${schema.$ref}`);
    return schemaExample(target, document, new Set([...visited, schema.$ref]));
  }
  if (schema.example !== undefined) return schema.example;
  if (schema.allOf) {
    return Object.assign(
      {},
      ...schema.allOf.map((part) => schemaExample(part, document, visited)),
    );
  }
  if (schema.properties) {
    return Object.fromEntries(
      Object.entries(schema.properties).map(([name, property]) => [
        name,
        schemaExample(property, document, visited),
      ]),
    );
  }
  if (schema.items) return [schemaExample(schema.items, document, visited)];
  return schema.default ?? schema.enum?.[0];
}

function addError(operation: OperationObject, status: number) {
  operation.responses[status] ??= { description: '' };
}

function documentErrors(operation: OperationObject, path: string) {
  for (const [code, response] of Object.entries(operation.responses)) {
    const status = Number(code);
    if (!response || '$ref' in response || status < 400) continue;
    const error =
      {
        400: 'Bad Request',
        401: 'Unauthorized',
        403: 'Forbidden',
        404: 'Not Found',
        409: 'Conflict',
        500: 'Internal Server Error',
        503: 'Service Unavailable',
      }[status] ?? 'Error';
    response.description ||= error;
    const message =
      status === 403
        ? 'You do not have permission to access this resource'
        : status === 503 &&
            operation.operationId === 'PaymentsController_create'
          ? 'Simulated card payments are disabled'
          : status === 503
            ? 'Password reset delivery is not configured'
            : error;
    const examples: Record<string, { value: object }> = {
      http: {
        value:
          status === 401
            ? { message: 'Unauthorized', statusCode: 401 }
            : { message, error, statusCode: status },
      },
    };
    if (status === 500) {
      examples.http = {
        value: { message: 'Internal server error', statusCode: status },
      };
    }
    if (status === 401) {
      const authMessage = {
        AuthController_login: 'Invalid credentials',
        AuthController_refresh: 'Invalid refresh token',
        AuthController_changePassword: 'Incorrect current password',
      }[operation.operationId ?? ''];
      if (authMessage) {
        examples.credentials = {
          value: { message: authMessage, error, statusCode: status },
        };
      }
      if (operation.operationId === 'AuthController_login')
        delete examples.http;
    }
    if (status === 400) {
      const body = operation.requestBody;
      const example =
        body && !('$ref' in body)
          ? body.content['application/json']?.example
          : undefined;
      const [field, value] = Object.entries(example ?? { page: 1 })[0] ?? [
        'page',
        1,
      ];
      examples.validation = {
        value: {
          message: [
            path === '/orders'
              ? 'items should not be empty'
              : field === 'email'
                ? 'email must be an email'
                : `${field} must be ${typeof value === 'string' ? 'a string' : typeof value === 'boolean' ? 'a boolean value' : 'an integer number'}`,
          ],
          error,
          statusCode: status,
        },
      };
      if (
        [
          'OrdersController_findOne',
          'OrdersController_findHistory',
          'OrdersController_cancelOrder',
        ].includes(operation.operationId ?? '')
      ) {
        examples.validation = {
          value: {
            message: 'Validation failed (numeric string is expected)',
            error,
            statusCode: status,
          },
        };
      }
      delete examples.http;
    }
    if (status === 404) {
      const entity = [
        'OrdersController_findOne',
        'OrdersController_findHistory',
        'OrdersController_updateStatus',
        'OrdersController_cancelOrder',
        'PaymentsController_create',
      ].includes(operation.operationId ?? '')
        ? 'Order'
        : path.startsWith('/notifications')
          ? 'Notification'
          : path.startsWith('/payments')
          ? 'Payment'
          : path.startsWith('/products') || path.startsWith('/orders')
            ? 'Product'
            : path.startsWith('/categories')
              ? 'Category'
              : 'User';
      const message =
        operation.operationId === 'ProductsController_create'
          ? 'Category with ID 1 not found'
          : operation.operationId === 'ProductsController_restore'
            ? 'Deleted product with ID 1 not found'
            : `${entity} with ID 1 not found`;
      examples.http = { value: { message, error, statusCode: status } };
    }
    if (status === 409) {
      const message =
        operation.operationId === 'PaymentsController_create'
          ? 'A payment already exists for this order'
          : operation.operationId === 'OrdersController_cancelOrder'
            ? 'Order is no longer cancellable'
            : operation.operationId === 'OrdersController_updateStatus'
              ? 'Order status changed concurrently'
              : path.startsWith('/auth')
                ? 'Email already registered'
                : path.startsWith('/products')
                  ? 'Product with SKU SHOE-001 already exists'
                  : operation.operationId === 'CategoriesController_remove'
                    ? 'Cannot delete category with 1 associated products'
                    : 'Category Footwear already exists';
      examples.http = { value: { message, error, statusCode: status } };
    }
    if ([400, 404, 409, 500].includes(status)) {
      examples.prisma = {
        value: {
          statusCode: status,
          error,
          message: {
            400: 'Foreign key constraint failed',
            404: 'Record not found',
            409: 'A record with this value already exists',
            500: 'Database error',
          }[status],
          timestamp: '2026-01-01T12:00:00.000Z',
          path,
        },
      };
    }
    response.content ??= {
      'application/json': {
        schema: { $ref: '#/components/schemas/ErrorResponseDto' },
        examples,
      },
    };
  }
}

export function createSwaggerDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Distributed Commerce API')
    .setDescription(
      'Modular e-commerce API. Public catalog reads do not require authentication. ' +
        'Log in, copy data.accessToken, and paste only the token into Authorize. ' +
        'Swagger sends `Authorization: Bearer <token>`. Catalog writes require ADMIN; order creation requires CUSTOMER. ' +
        'Refresh and logout currently require an access JWT as well as the refreshToken body.',
    )
    .setVersion('1.0.0')
    .addTag(
      'Authentication',
      'Registration, JWT sessions, and password management',
    )
    .addTag('Users', 'Authenticated customer profiles')
    .addTag(
      'Products',
      'Public catalog, filtering and pagination; ADMIN writes',
    )
    .addTag('Categories', 'Public category catalog; ADMIN writes')
    .addTag('Orders', 'Customer order creation')
    .addTag('Application', 'Application information')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          'Paste the access token only, without quotes or the Bearer prefix.',
      },
      bearerScheme,
    )
    .addSecurityRequirements(bearerScheme)
    .build();

  const document = SwaggerModule.createDocument(app, config, {
    extraModels: [ErrorResponseDto],
    autoTagControllers: false,
    operationIdFactory: (controller, method) => `${controller}_${method}`,
  });
  const metadata = new Map<string, { public: boolean; roles: Role[] }>();
  const reflector = new Reflector();
  const scanner = new MetadataScanner();
  for (const module of app.get(ModulesContainer).values()) {
    for (const { metatype } of module.controllers.values()) {
      if (!metatype) continue;
      for (const name of scanner.getAllMethodNames(metatype.prototype)) {
        const handler = metatype.prototype[name];
        metadata.set(`${metatype.name}_${name}`, {
          public:
            reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
              handler,
              metatype,
            ]) === true,
          roles:
            reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
              handler,
              metatype,
            ]) ?? [],
        });
      }
    }
  }
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of methods) {
      const operation = item[method];
      if (!operation) continue;
      const auth = metadata.get(operation.operationId!);
      if (!auth)
        throw new Error(
          `Missing authentication metadata for ${operation.operationId}`,
        );
      if (auth.public) operation.security = [];
      else {
        // Inherit document security, rather than repeating bearer decorators.
        delete operation.security;
        addError(operation, 401);
      }
      if (auth.roles.length) {
        operation.description = [
          operation.description,
          `Required role: ${auth.roles.join(' or ')}.`,
        ]
          .filter(Boolean)
          .join('\n\n');
        addError(operation, 403);
      }
      const body = operation.requestBody;
      const hasQuery = operation.parameters?.some(
        (parameter) => !('$ref' in parameter) && parameter.in === 'query',
      );
      if (body || hasQuery) addError(operation, 400);
      addError(operation, 500);
      if (body && !('$ref' in body)) {
        for (const media of Object.values(body.content)) {
          if (media.schema && !media.examples && media.example === undefined)
            media.example = schemaExample(media.schema, document);
        }
      }
      documentErrors(operation, path);
      for (const response of Object.values(operation.responses)) {
        if (!response || '$ref' in response) continue;
        for (const media of Object.values(response.content ?? {})) {
          if (media.schema && !media.examples && media.example === undefined) {
            media.example = schemaExample(media.schema, document);
          }
        }
      }
    }
  }
  return document;
}

export function setupSwagger(app: INestApplication) {
  SwaggerModule.setup('api/docs', app, createSwaggerDocument(app), {
    jsonDocumentUrl: '/api/docs-json',
    customSiteTitle: 'Distributed Commerce API documentation',
    swaggerOptions: {
      persistAuthorization: true,
      displayRequestDuration: true,
      docExpansion: 'list',
      filter: true,
      tagsSorter: 'alpha',
      operationsSorter: 'alpha',
      defaultModelsExpandDepth: 1,
    },
  });
}
