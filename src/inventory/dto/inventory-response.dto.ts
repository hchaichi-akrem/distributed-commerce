import { ApiProperty } from '@nestjs/swagger';

export class InventoryResponseDto {
  @ApiProperty({ type: 'integer', example: 1 }) productId: number;
  @ApiProperty({ type: String, example: 'Running Shoes' }) productName: string;
  @ApiProperty({ type: String, nullable: true, example: 'SHOE-001' }) sku: string | null;
  @ApiProperty({ type: 'integer', example: 25 }) quantity: number;
  @ApiProperty({ type: 'integer', example: 3 }) reservedQuantity: number;
  @ApiProperty({ type: 'integer', example: 22 }) availableQuantity: number;
  @ApiProperty({ type: 'integer', example: 5 }) lowStockThreshold: number;
  @ApiProperty({ type: Boolean, example: false }) isLowStock: boolean;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt: Date;
}
