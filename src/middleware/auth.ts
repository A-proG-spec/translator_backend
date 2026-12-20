import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { AppError } from './errorHandler.js';

export interface AuthUser {
  id: string;
  email: string;
  tokenVersion: number;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return next(new AppError(401, 'unauthorized', 'missing token'));
  }
  const token = header.slice(7);

  let payload: { sub: string; tv: number };
  try {
    payload = verifyAccessToken(token);
  } catch {
    return next(new AppError(401, 'unauthorized', 'invalid token'));
  }

  void (async () => {
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, tokenVersion: true, status: true },
    });
    if (!user || user.status !== 'active' || user.tokenVersion !== payload.tv) {
      return next(new AppError(401, 'unauthorized', 'token revoked'));
    }
    req.user = { id: user.id, email: user.email, tokenVersion: user.tokenVersion };
    next();
  })().catch(next);
}