import { Test, TestingModule } from '@nestjs/testing';
import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';
import { QueryProductsDto } from './dto/query-products.dto.js';

describe('ProductsController', () => {
  let controller: ProductsController;

  const service = {
    findAll: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  };

  const product = {
    id: 1,
    name: 'Running Shoes',
    price: 120,
    stock: 10,
    categoryId: 1,
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProductsController],
      providers: [
        {
          provide: ProductsService,
          useValue: service,
        },
      ],
    }).compile();

    controller = module.get<ProductsController>(ProductsController);
  });

  describe('findAll', () => {
    it('should return all products with query filters', async () => {
      const query: QueryProductsDto = {
        search: 'shoe',
        page: 1,
        limit: 10,
        sortBy: 'createdAt',
        order: 'desc',
      };
      service.findAll.mockResolvedValue({ data: [product] });

      await expect(controller.findAll(query)).resolves.toEqual({
        data: [product],
      });

      expect(service.findAll).toHaveBeenCalledWith(query);
    });
  });

  describe('findOne', () => {
    it('should return a product by numeric ID', async () => {
      service.findOne.mockResolvedValue(product);

      await expect(controller.findOne('1')).resolves.toEqual(product);

      expect(service.findOne).toHaveBeenCalledWith(1);
    });
  });

  describe('create', () => {
    it('should create a product', async () => {
      const dto = {
        name: 'Running Shoes',
        price: 120,
        stock: 10,
        categoryId: 1,
      };

      service.create.mockResolvedValue(product);

      await expect(controller.create(dto)).resolves.toEqual(product);

      expect(service.create).toHaveBeenCalledWith(dto);
    });
  });

  describe('update', () => {
    it('should update a product by numeric ID', async () => {
      const dto = { name: 'Updated Shoes' };
      const updatedProduct = { ...product, ...dto };

      service.update.mockResolvedValue(updatedProduct);

      await expect(controller.update('1', dto)).resolves.toEqual(
        updatedProduct,
      );

      expect(service.update).toHaveBeenCalledWith(1, dto);
    });
  });

  describe('remove', () => {
    it('should delete a product by numeric ID', async () => {
      service.remove.mockResolvedValue(product);

      await expect(controller.remove('1')).resolves.toEqual(product);

      expect(service.remove).toHaveBeenCalledWith(1);
    });
  });
});
