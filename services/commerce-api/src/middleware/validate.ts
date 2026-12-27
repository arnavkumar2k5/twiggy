import type { RequestHandler } from 'express';
import type { z } from 'zod';
import { ApiError } from '../errors.js';

function formatIssues(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({
    path: issue.path.join('.') || '<root>',
    message: issue.message,
  }));
}

export function validateBody<TSchema extends z.ZodTypeAny>(schema: TSchema): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      next(
        new ApiError(
          400,
          'VALIDATION_ERROR',
          'Request body validation failed.',
          formatIssues(result.error),
        ),
      );
      return;
    }
    req.body = result.data;
    next();
  };
}

export function validateQuery<TSchema extends z.ZodTypeAny>(schema: TSchema): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      next(
        new ApiError(
          400,
          'VALIDATION_ERROR',
          'Query parameter validation failed.',
          formatIssues(result.error),
        ),
      );
      return;
    }
    req.query = result.data as typeof req.query;
    next();
  };
}

export function validateParams<TSchema extends z.ZodTypeAny>(schema: TSchema): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.params);
    if (!result.success) {
      next(
        new ApiError(
          400,
          'VALIDATION_ERROR',
          'Route parameter validation failed.',
          formatIssues(result.error),
        ),
      );
      return;
    }
    req.params = result.data as typeof req.params;
    next();
  };
}
