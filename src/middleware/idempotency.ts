import type { Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { AppError } from './errorHandler.js';
import { withIdempotency, type IdempotentResponse } from '../utils/idempotency.js';

export function idempotencyMiddleware(req: Request, res: Response, next: NextFunction) {
  const header = req.headers['idempotency-key'];
  if (header === undefined) return next();
  const key = typeof header === 'string' ? header : '';
  if (key.length < 8 || key.length > 128) {
    return next(new AppError(400, 'validation_error', 'Idempotency-Key must be 8..128 characters'));
  }

  const originalJson = res.json.bind(res);
  let captured: IdempotentResponse | undefined;
  res.json = ((body: unknown) => {
    captured = {
      status: res.statusCode,
      body: (body === undefined ? null : JSON.parse(JSON.stringify(body))) as Prisma.InputJsonValue,
    };
    return originalJson(body);
  }) as typeof res.json;

  void withIdempotency(key, req.user!.id, `${req.method} ${req.path}`, () =>
    new Promise<IdempotentResponse>((resolve, reject) => {
      const onClose = () => reject(new Error('response closed before completion'));
      res.once('finish', () => {
        res.off('close', onClose);
        resolve(captured ?? { status: res.statusCode, body: Prisma.JsonNull });
      });
      res.once('close', onClose);
      next();
    }),
  )
    .then((result) => {
      if (result.cached) {
        res.json = originalJson;
        res.status(result.status).json(result.body);
      }
    })
    .catch((err: unknown) => {
      if (!res.headersSent) next(err);
    });
}
