import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';

import { ApiTags, ApiOperation, ApiParam } from '@nestjs/swagger';
import {
  ApiDataResponse,
  ApiStandardResponses,
} from '../common/decorators/api-response.decorator.js';
import {
  CategoryResponseDto,
  CategoryWithCountResponseDto,
} from '../common/swagger/response.dto.js';

import { CategoriesService } from './categories.service.js';
import { CreateCategoryDto } from './dto/create-category.dto.js';
import { UpdateCategoryDto } from './dto/update-category.dto.js';
import { Public } from '../auth/decorators/public.decorator.js';

@ApiTags('Categories')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Get all categories' })
  @ApiDataResponse(CategoryWithCountResponseDto, { array: true })
  findAll() {
    return this.categoriesService.findAll();
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get category by ID' })
  @ApiParam({ name: 'id', type: Number })
  @ApiDataResponse(CategoryWithCountResponseDto)
  @ApiStandardResponses(404)
  findOne(@Param('id') id: string) {
    return this.categoriesService.findOne(Number(id));
  }

  @Roles('ADMIN')
  @Post()
  @ApiOperation({ summary: 'Create a category' })
  @ApiDataResponse(CategoryResponseDto, { status: 201 })
  @ApiStandardResponses(409)
  create(@Body() createCategoryDto: CreateCategoryDto) {
    return this.categoriesService.create(createCategoryDto);
  }

  @Roles('ADMIN')
  @Patch(':id')
  @ApiOperation({ summary: 'Update a category' })
  @ApiParam({ name: 'id', type: Number })
  @ApiDataResponse(CategoryResponseDto)
  @ApiStandardResponses(404, 409)
  update(
    @Param('id') id: string,
    @Body() updateCategoryDto: UpdateCategoryDto,
  ) {
    return this.categoriesService.update(Number(id), updateCategoryDto);
  }

  @Roles('ADMIN')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a category' })
  @ApiDataResponse(CategoryResponseDto)
  @ApiStandardResponses(404, 409)
  @ApiParam({ name: 'id', type: Number })
  remove(@Param('id') id: string) {
    return this.categoriesService.remove(Number(id));
  }
}
