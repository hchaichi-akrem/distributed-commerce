import {
  Controller,
  Get,
  Param,
  Post,
  Patch,
  Body,
  Delete,
} from '@nestjs/common';
import { Query } from '@nestjs/common';
import { QueryProductsDto } from './dto/query-products.dto.js';
import { ProductsService } from './products.service.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';
import { ApiTags, ApiOperation, ApiParam } from '@nestjs/swagger';
import {
  ApiDataResponse,
  ApiStandardResponses,
} from '../common/decorators/api-response.decorator.js';
import {
  DeletedProductResponseDto,
  ProductWithCategoryResponseDto,
} from '../common/swagger/response.dto.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';

@ApiTags('Products')
@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Get all products with filtering and pagination' })
  @ApiDataResponse(ProductWithCategoryResponseDto, { paginated: true })
  findAll(@Query() query: QueryProductsDto) {
    return this.productsService.findAll(query);
  }

  @Public()
  @ApiOperation({ summary: 'Get a product by ID' })
  @ApiDataResponse(ProductWithCategoryResponseDto)
  @ApiStandardResponses(404)
  @ApiParam({ name: 'id', type: Number, description: 'Product ID', example: 1 })
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.productsService.findOne(Number(id));
  }

  @Roles('ADMIN')
  @Post()
  @ApiOperation({ summary: 'Create a product' })
  @ApiDataResponse(ProductWithCategoryResponseDto, { status: 201 })
  @ApiStandardResponses(404, 409)
  create(@Body() createProductDto: CreateProductDto) {
    return this.productsService.create(createProductDto);
  }

  @Roles('ADMIN')
  @Patch(':id')
  @ApiOperation({ summary: 'Update a product by ID' })
  @ApiDataResponse(ProductWithCategoryResponseDto)
  @ApiStandardResponses(404, 409)
  @ApiParam({ name: 'id', type: Number, description: 'Product ID', example: 1 })
  update(@Param('id') id: string, @Body() updateProductDto: UpdateProductDto) {
    return this.productsService.update(Number(id), updateProductDto);
  }

  @Roles('ADMIN')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a product by ID' })
  @ApiDataResponse(DeletedProductResponseDto, {
    description: 'Soft-deleted product; category relation is not included',
  })
  @ApiStandardResponses(404)
  @ApiParam({ name: 'id', type: Number, description: 'Product ID', example: 1 })
  remove(@Param('id') id: string) {
    return this.productsService.remove(Number(id));
  }

  @Roles('ADMIN')
  @Patch(':id/restore')
  @ApiOperation({ summary: 'Restore a deleted product' })
  @ApiParam({ name: 'id', type: Number })
  @ApiDataResponse(ProductWithCategoryResponseDto)
  @ApiStandardResponses(404)
  restore(@Param('id') id: string) {
    return this.productsService.restore(Number(id));
  }
}
