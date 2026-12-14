
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';

import { Prisma } from '../generated/prisma/client.js';

@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  catch(exception: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let error = 'Internal Server Error';
    let message = 'Database error';

    switch (exception.code) {
      case 'P2002':
        status = HttpStatus.CONFLICT;
        error = 'Conflict';
        message = 'A record with this value already exists';
        break;

      case 'P2025':
        status = HttpStatus.NOT_FOUND;
        error = 'Not Found';
        message = 'Record not found';
        break;

      case 'P2003':
        status = HttpStatus.BAD_REQUEST;
        error = 'Bad Request';
        message = 'Foreign key constraint failed';
        break;

      case 'P2000':
        status = HttpStatus.BAD_REQUEST;
        error = 'Bad Request';
        message = 'The provided value is too long for this field';
        break;

      case 'P2011':
      case 'P2012':
        status = HttpStatus.BAD_REQUEST;
        error = 'Bad Request';
        message = 'A required database field is missing';
        break;
    }

    response.status(status).json({
      statusCode: status,
      error,
      message,
      timestamp: new Date().toISOString(),
      path: request.url,
    });
  }
}
