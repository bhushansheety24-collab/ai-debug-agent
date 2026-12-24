export type AiErrorReason =
  | 'NOT_CONFIGURED'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'UNAVAILABLE'
  | 'INVALID_RESPONSE';

interface AiErrorDetails {
  /** For the log only. Must not contain secrets or user input. */
  detail?: string;
  /** Seconds after which the AI service asked to be called again. */
  retryAfter?: number;
}

/** The message is safe to show to API clients. */
export class AiError extends Error {
  readonly detail?: string;
  readonly retryAfter?: number;

  constructor(
    readonly reason: AiErrorReason,
    message: string,
    { detail, retryAfter }: AiErrorDetails = {},
  ) {
    super(message);
    this.detail = detail;
    this.retryAfter = retryAfter;
  }
}
