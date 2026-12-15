import { applyDecorators, type Type } from '@nestjs/common';
import { ApiExtraModels, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { PaginationMetaDto } from '../swagger/response.dto.js';

export function ApiDataResponse(
  model: Type,
  options: {
    status?: number;
    description?: string;
    array?: boolean;
    paginated?: boolean;
    example?: Record<string, unknown>;
  } = {},
) {
  return applyDecorators(
    ApiExtraModels(model, PaginationMetaDto),
    ApiResponse({
      status: options.status ?? 200,
      description: options.description ?? 'Request completed successfully',
      schema: {
        ...(options.example && { example: options.example }),
        type: 'object',
        required: options.paginated ? ['data', 'meta'] : ['data'],
        properties: {
          data:
            options.array || options.paginated
              ? { type: 'array', items: { $ref: getSchemaPath(model) } }
              : { $ref: getSchemaPath(model) },
          ...(options.paginated && {
            meta: { $ref: getSchemaPath(PaginationMetaDto) },
          }),
        },
      },
    }),
  );
}

export function ApiStandardResponses(...statuses: number[]) {
  return applyDecorators(
    ...statuses.map((status) => ApiResponse({ status, description: '' })),
  );
}
