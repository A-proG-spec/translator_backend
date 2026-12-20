import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { AppError } from './errorHandler.js';

/**
 * Verifies req.params.id is a meeting owned by req.user.
 * Attaches req.meeting for downstream handlers.
 */
export async function requireMeetingOwner(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  try {
    const raw = req.params.id;
    const id = Array.isArray(raw) ? raw[0] : raw;
    if (!id) throw new AppError(400, 'invalid_id', 'meeting id required');

    const meeting = await prisma.meeting.findUnique({
      where: { id },
      select: { id: true, userId: true, status: true, sourceLang: true, targetLang: true },
    });

    if (!meeting || meeting.userId !== req.user?.id) {
      throw new AppError(404, 'not_found', 'meeting not found');
    }

    (req as Request & { meeting: typeof meeting }).meeting = meeting;
    next();
  } catch (err) {
    next(err);
  }
}