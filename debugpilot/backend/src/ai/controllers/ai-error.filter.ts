import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import { AiError, type AiErrorReason } from '../types/ai-error.js';

const HTTP_STATUS: Record<AiErrorReason, HttpStatus> = {
  NOT_CONFIGURED: HttpStatus.SERVICE_UNAVAILABLE,
  TIMEOUT: HttpStatus.GATEWAY_TIMEOUT,
  RATE_LIMITED: HttpStatus.SERVICE_UNAVAILABLE,
  UNAVAILABLE: HttpStatus.BAD_GATEWAY,
  INVALID_RESPONSE: HttpStatus.BAD_GATEWAY,
};

/** Turns AI failures into responses without internal details. */
@Catch(AiError)
export class AiErrorFilter implements ExceptionFilter<AiError> {
  catch(error: AiError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const statusCode = HTTP_STATUS[error.reason];
    if (error.retryAfter !== undefined) {
      response.setHeader('Retry-After', String(error.retryAfter));
    }
    response
      .status(statusCode)
      .json({ statusCode, error: error.reason, message: error.message });
  }
}
