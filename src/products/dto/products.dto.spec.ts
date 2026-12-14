
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CreateProductDto } from './create-product.dto.js';
import { UpdateProductDto } from './update-product.dto.js';
import { QueryProductsDto } from './query-products.dto.js';

describe('Products DTOs', () => {
  describe('CreateProductDto', () => {
    it('should accept valid product data', async () => {
      const dto = plainToInstance(CreateProductDto, {
        name: 'Running Shoes',
        description: 'Sport shoes',
        sku: 'SHOE-001',
        price: 120,
        stock: 10,
        isActive: true,
        categoryId: 1,
      });

      const errors = await validate(dto);

      expect(errors).toHaveLength(0);
    });

    it('should require a category on creation', async () => {
      const dto = plainToInstance(CreateProductDto, {
        name: 'Running Shoes',
        price: 120,
        stock: 10,
      });

      const errors = await validate(dto);

      expect(errors.some((error) => error.property === 'categoryId')).toBe(true);
    });

    it('should reject invalid product data', async () => {
      const dto = plainToInstance(CreateProductDto, {
        name: 'A'.repeat(151),
        sku: 'S'.repeat(101),
        price: 0,
        stock: -1,
      });

      const errors = await validate(dto);

      expect(errors.length).toBeGreaterThan(0);
    });

    it('should reject a non-string product name', async () => {
      const dto = plainToInstance(CreateProductDto, {
        name: 123,
        price: 120,
        stock: 10,
      });

      const errors = await validate(dto);

      expect(errors.some((error) => error.property === 'name')).toBe(true);
    });
  });

  describe('UpdateProductDto', () => {
    it('should accept partial product data', async () => {
      const dto = plainToInstance(UpdateProductDto, {
        name: 'Updated Shoes',
      });

      const errors = await validate(dto);

      expect(errors).toHaveLength(0);
    });

    it('should accept an empty update object', async () => {
      const dto = plainToInstance(UpdateProductDto, {});

      const errors = await validate(dto);

      expect(errors).toHaveLength(0);
    });

    it('should reject invalid updated price', async () => {
      const dto = plainToInstance(UpdateProductDto, {
        price: -10,
      });

      const errors = await validate(dto);

      expect(errors.some((error) => error.property === 'price')).toBe(true);
    });
  });

  describe('QueryProductsDto', () => {
    it('should transform query strings into correct types', async () => {
      const dto = plainToInstance(QueryProductsDto, {
        isActive: 'false',
        minPrice: '10',
        maxPrice: '30',
        page: '2',
        limit: '5',
      });

      const errors = await validate(dto);

      expect(errors).toHaveLength(0);
      expect(dto.isActive).toBe(false);
      expect(dto.minPrice).toBe(10);
      expect(dto.maxPrice).toBe(30);
      expect(dto.page).toBe(2);
      expect(dto.limit).toBe(5);
    });

    it('should apply default pagination and sorting values', () => {
      const dto = plainToInstance(QueryProductsDto, {});

      expect(dto.page).toBe(1);
      expect(dto.limit).toBe(10);
      expect(dto.sortBy).toBe('createdAt');
      expect(dto.order).toBe('desc');
    });

    it('should reject minPrice greater than maxPrice', async () => {
      const dto = plainToInstance(QueryProductsDto, {
        minPrice: '100',
        maxPrice: '50',
      });

      const errors = await validate(dto);

      expect(
        errors.some((error) =>
          error.constraints?.isMinPriceLessThanMaxPrice,
        ),
      ).toBe(true);
    });

    it('should reject invalid isActive values', async () => {
      const dto = plainToInstance(QueryProductsDto, {
        isActive: 'invalid',
      });

      const errors = await validate(dto);

      expect(errors.some((error) => error.property === 'isActive')).toBe(true);
    });

    it('should reject pagination values outside allowed limits', async () => {
      const dto = plainToInstance(QueryProductsDto, {
        page: '0',
        limit: '101',
      });

      const errors = await validate(dto);

      expect(errors.some((error) => error.property === 'page')).toBe(true);
      expect(errors.some((error) => error.property === 'limit')).toBe(true);
    });
  });
});
