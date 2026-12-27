import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { ApiError } from '../errors.js';

export interface AuthPayload {
  userId: string;
  email: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthPayload;
    }
  }
}

export function signAuthToken(payload: AuthPayload, secret: string, expiresIn: string): string {
  return jwt.sign({ sub: payload.userId, email: payload.email }, secret, {
    algorithm: 'HS256',
    expiresIn: expiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAuthToken(token: string, secret: string): AuthPayload {
  const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
  if (typeof decoded !== 'object' || decoded === null) {
    throw new ApiError(401, 'INVALID_TOKEN', 'Authentication token is invalid.');
  }
  const sub = decoded.sub;
  const email = (decoded as { email?: unknown }).email;
  if (typeof sub !== 'string' || sub.length === 0 || typeof email !== 'string') {
    throw new ApiError(401, 'INVALID_TOKEN', 'Authentication token payload is invalid.');
  }
  return { userId: sub, email };
}

export function createRequireAuth(secret: string): RequestHandler {
  return (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      next(new ApiError(401, 'UNAUTHORIZED', 'Missing or malformed Authorization Bearer token.'));
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      next(new ApiError(401, 'UNAUTHORIZED', 'Missing Authorization Bearer token.'));
      return;
    }

    try {
      req.auth = verifyAuthToken(token, secret);
      next();
    } catch (error) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      if (error instanceof jwt.TokenExpiredError) {
        next(new ApiError(401, 'TOKEN_EXPIRED', 'Authentication token has expired.'));
        return;
      }
      next(new ApiError(401, 'INVALID_TOKEN', 'Authentication token is invalid.'));
    }
  };
}
