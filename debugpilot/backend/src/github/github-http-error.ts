import { HttpException, HttpStatus } from '@nestjs/common';
import { GitHubError, type GitHubErrorReason } from './github.client.js';

const HTTP_STATUS: Record<GitHubErrorReason, HttpStatus> = {
  NOT_FOUND: HttpStatus.NOT_FOUND,
  ACCESS_DENIED: HttpStatus.UNPROCESSABLE_ENTITY,
  RATE_LIMITED: HttpStatus.SERVICE_UNAVAILABLE,
  UNAVAILABLE: HttpStatus.BAD_GATEWAY,
};

/** Passes other errors on unchanged. */
export function throwAsHttp(error: unknown): never {
  if (!(error instanceof GitHubError)) throw error;
  throw new HttpException(error.message, HTTP_STATUS[error.reason]);
}
