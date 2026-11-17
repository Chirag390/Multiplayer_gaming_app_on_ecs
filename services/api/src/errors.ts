import { ERROR_CODES, type ErrorCode } from '@neon-arena/shared';

export interface ErrorDetail {
  path: string;
  message: string;
}

/**
 * An error the client is meant to see. Anything thrown that is not an AppError is
 * treated as a bug: the client gets a generic 500 and the detail goes to the logs only.
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details: ErrorDetail[] = [],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const errors = {
  validation: (message: string, details: ErrorDetail[] = []) =>
    new AppError(400, ERROR_CODES.VALIDATION_ERROR, message, details),
  unauthorized: (message = 'Log in to continue.') => new AppError(401, ERROR_CODES.UNAUTHORIZED, message),
  invalidCredentials: () =>
    new AppError(401, ERROR_CODES.INVALID_CREDENTIALS, 'Wrong email, username or password.'),
  forbidden: (message = 'You are not allowed to do that.') => new AppError(403, ERROR_CODES.FORBIDDEN, message),
  notFound: (message = 'Not found.') => new AppError(404, ERROR_CODES.NOT_FOUND, message),
  conflict: (code: ErrorCode, message: string, details: ErrorDetail[] = []) => new AppError(409, code, message, details),
  rateLimited: () => new AppError(429, ERROR_CODES.RATE_LIMITED, 'Too many requests. Wait a moment and try again.'),
};
