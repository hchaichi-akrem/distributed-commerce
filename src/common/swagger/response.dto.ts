import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';

export class PaginationMetaDto {
  @ApiProperty({
    type: 'integer',
    example: 1,
    description: 'Total matching records',
  })
  total: number;

  @ApiProperty({ type: 'integer', example: 1 })
  page: number;

  @ApiProperty({ type: 'integer', example: 10 })
  limit: number;

  @ApiProperty({ type: 'integer', example: 1 })
  totalPages: number;
}

export class MessageResponseDto {
  @ApiProperty({ type: String, example: 'Request completed successfully' })
  message: string;
}

export class AuthenticationResponseDto {
  @ApiProperty({
    type: String,
    example: 'example-access-token',
    description: 'JWT access token',
  })
  accessToken: string;

  @ApiProperty({
    type: String,
    example: 'example-refresh-token',
    description: 'Opaque refresh token; rotated on refresh',
  })
  refreshToken: string;

  @ApiProperty({ type: String, enum: ['Bearer'], example: 'Bearer' })
  tokenType: string;
}

export class UserResponseDto {
  @ApiProperty({ type: 'integer', example: 1 })
  id: number;

  @ApiProperty({
    type: String,
    example: 'customer@example.com',
    format: 'email',
  })
  email: string;

  @ApiProperty({ type: String, example: 'John' })
  firstName: string;

  @ApiProperty({ type: String, example: 'Doe' })
  lastName: string;

  @ApiProperty({
    type: String,
    enum: ['ADMIN', 'CUSTOMER'],
    example: 'CUSTOMER',
  })
  role: string;

  @ApiProperty({ type: Boolean, example: true })
  isActive: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-01-01T12:00:00.000Z',
  })
  createdAt: string;
}

export class UserDetailsResponseDto extends UserResponseDto {
  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-01-01T12:00:00.000Z',
  })
  updatedAt: string;
}

export class CategoryResponseDto {
  @ApiProperty({ type: 'integer', example: 1 })
  id: number;

  @ApiProperty({ type: String, example: 'Footwear' })
  name: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Shoes and accessories',
  })
  description: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-01-01T12:00:00.000Z',
  })
  createdAt: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-01-01T12:00:00.000Z',
  })
  updatedAt: string;
}

export class CategoryWithCountResponseDto extends CategoryResponseDto {
  @ApiProperty({
    type: 'object',
    required: ['products'],
    properties: { products: { type: 'integer', example: 1 } },
  })
  _count: { products: number };
}

export class ProductResponseDto {
  @ApiProperty({ type: 'integer', example: 1 })
  id: number;

  @ApiProperty({ type: String, example: 'Running Shoes' })
  name: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Lightweight running shoes',
  })
  description: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'SHOE-001' })
  sku: string | null;

  @ApiProperty({
    type: String,
    example: '120',
    description: 'Prisma Decimal serialized as a JSON string',
  })
  price: string;

  @ApiProperty({ type: 'integer', example: 10 })
  stock: number;

  @ApiProperty({ type: Boolean, example: true })
  isActive: boolean;

  @ApiProperty({ type: 'integer', example: 1 })
  categoryId: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-01-01T12:00:00.000Z',
  })
  createdAt: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-01-01T12:00:00.000Z',
  })
  updatedAt: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    example: null,
  })
  deletedAt: string | null;
}

export class ProductWithCategoryResponseDto extends ProductResponseDto {
  @ApiProperty({ type: CategoryResponseDto })
  category: CategoryResponseDto;
}

export class DeletedProductResponseDto extends ProductResponseDto {
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: false,
    example: '2026-01-01T12:00:00.000Z',
  })
  declare deletedAt: string;
}

export class OrderItemResponseDto {
  @ApiProperty({ type: 'integer', example: 1 })
  id: number;

  @ApiProperty({ type: 'integer', example: 1 })
  productId: number;

  @ApiProperty({ type: 'integer', example: 2 })
  quantity: number;

  @ApiProperty({
    type: String,
    example: '100',
    description: 'Prisma Decimal as a JSON string',
  })
  unitPrice: string;

  @ApiProperty({
    type: String,
    example: '200',
    description: 'Prisma Decimal as a JSON string',
  })
  subtotal: string;
}

export class OrderResponseDto {
  @ApiProperty({ type: 'integer', example: 1 })
  id: number;

  @ApiProperty({ type: 'integer', example: 2 })
  userId: number;

  @ApiProperty({
    enum: [
      'PENDING',
      'CONFIRMED',
      'PROCESSING',
      'SHIPPED',
      'DELIVERED',
      'CANCELLED',
    ],
    example: 'PENDING',
  })
  status: string;

  @ApiProperty({
    type: String,
    example: '250',
    description: 'Prisma Decimal as a JSON string',
  })
  totalAmount: string;

  @ApiProperty({ type: [OrderItemResponseDto] })
  items: OrderItemResponseDto[];

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-01-01T12:00:00.000Z',
  })
  createdAt: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-01-01T12:00:00.000Z',
  })
  updatedAt: string;
}

export class OrderStatusResponseDto extends OmitType(OrderResponseDto, [
  'items',
] as const) {}

export class PaymentResponseDto {
  @ApiProperty({ type: 'integer', example: 1 })
  id: number;

  @ApiProperty({ type: 'integer', example: 1 })
  orderId: number;

  @ApiProperty({
    type: String,
    example: '250',
    description: 'Prisma Decimal as a JSON string',
  })
  amount: string;

  @ApiProperty({
    enum: ['PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED'],
    example: 'PENDING',
  })
  status: string;

  @ApiProperty({
    enum: ['CASH_ON_DELIVERY', 'CARD'],
    example: 'CASH_ON_DELIVERY',
  })
  method: string;

  @ApiProperty({ type: String, nullable: true, example: null })
  transactionReference: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-01-01T12:00:00.000Z',
  })
  createdAt: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-01-01T12:00:00.000Z',
  })
  updatedAt: string;
}

export class OrderHistoryActorResponseDto {
  @ApiProperty({ type: 'integer', example: 4 })
  id: number;

  @ApiProperty({ type: String, example: 'John' })
  firstName: string;

  @ApiProperty({ type: String, example: 'Doe' })
  lastName: string;
}

export class OrderStatusHistoryResponseDto {
  @ApiProperty({ type: 'integer', example: 1 })
  id: number;

  @ApiProperty({ type: 'integer', example: 1 })
  orderId: number;

  @ApiProperty({
    enum: [
      'PENDING',
      'CONFIRMED',
      'PROCESSING',
      'SHIPPED',
      'DELIVERED',
      'CANCELLED',
    ],
    example: 'PENDING',
  })
  status: string;

  @ApiProperty({ type: 'integer', nullable: true, example: 4 })
  changedBy: number | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-01-01T12:00:00.000Z',
  })
  createdAt: string;

  @ApiProperty({ type: OrderHistoryActorResponseDto, nullable: true })
  changedByUser: OrderHistoryActorResponseDto | null;
}

export class OrderProductResponseDto {
  @ApiProperty({ type: 'integer', example: 1 })
  id: number;

  @ApiProperty({ type: String, example: 'Running Shoes' })
  name: string;

  @ApiProperty({ type: String, nullable: true, example: 'SHOE-001' })
  sku: string | null;
}

export class MyOrderItemResponseDto extends OrderItemResponseDto {
  @ApiProperty({ type: OrderProductResponseDto })
  product: OrderProductResponseDto;
}

export class MyOrderResponseDto extends OmitType(OrderResponseDto, [
  'userId',
  'items',
] as const) {
  @ApiProperty({ type: [MyOrderItemResponseDto] })
  items: MyOrderItemResponseDto[];
}

export class OrderCustomerResponseDto {
  @ApiProperty({ type: 'integer', example: 2 })
  id: number;

  @ApiProperty({
    type: String,
    format: 'email',
    example: 'customer@example.com',
  })
  email: string;

  @ApiProperty({ type: String, example: 'John' })
  firstName: string;

  @ApiProperty({ type: String, example: 'Doe' })
  lastName: string;
}

export class OrderDetailsResponseDto extends OmitType(OrderResponseDto, [
  'items',
] as const) {
  @ApiProperty({ type: [MyOrderItemResponseDto] })
  items: MyOrderItemResponseDto[];

  @ApiProperty({ type: OrderCustomerResponseDto })
  user: OrderCustomerResponseDto;
}

export class ErrorResponseDto {
  @ApiProperty({ type: 'integer', example: 400 })
  statusCode: number;

  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    example: ['email must be an email'],
  })
  message: string | string[];

  @ApiPropertyOptional({
    type: String,
    example: 'Bad Request',
    description: 'Absent for the default JWT Unauthorized response',
  })
  error?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    description: 'Present only for PrismaExceptionFilter responses',
  })
  timestamp?: string;

  @ApiPropertyOptional({
    type: String,
    description:
      'Request URL; present only for PrismaExceptionFilter responses',
  })
  path?: string;
}
