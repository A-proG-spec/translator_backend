import type { Request, Response, NextFunction } from 'express';
import * as meetingService from '../services/meetingService.js';
import { AppError } from '../middleware/errorHandler.js';
import { paramString } from '../utils/params.js';

export async function create(req: Request, res: Response, next: NextFunction) {
  try {
    const user = req.user!;
    const input = req.body as { title: string; sourceLang: string; targetLang: string };
    const meeting = await meetingService.createMeeting(user.id, input);
    res.status(201).json({ meeting });
  } catch (err) { next(err); }
}

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    const user = req.user!;
    const q = (req as Request & { validQuery: { limit: number; offset: number } }).validQuery;
    const result = await meetingService.listMeetings(user.id, q.limit, q.offset);
    res.json(result);
  } catch (err) { next(err); }
}

export async function getOne(req: Request, res: Response, next: NextFunction) {
  try {
    const user = req.user!;
    const id = paramString(req.params.id);
    if (!id) throw new AppError(400, 'invalid_id', 'meeting id required');
    const meeting = await meetingService.getMeeting(user.id, id);
    res.json({ meeting });
  } catch (err) { next(err); }
}

export async function update(req: Request, res: Response, next: NextFunction) {
  try {
    const user = req.user!;
    const id = paramString(req.params.id);
    if (!id) throw new AppError(400, 'invalid_id', 'meeting id required');
    const { title } = req.body as { title?: string };
    if (!title) throw new AppError(400, 'validation_error', 'title required');
    const meeting = await meetingService.updateMeeting(user.id, id, title);
    res.json({ meeting });
  } catch (err) { next(err); }
}

export async function remove(req: Request, res: Response, next: NextFunction) {
  try {
    const user = req.user!;
    const id = paramString(req.params.id);
    if (!id) throw new AppError(400, 'invalid_id', 'meeting id required');
    await meetingService.deleteMeeting(user.id, id);
    res.status(204).end();
  } catch (err) { next(err); }
}

export async function finalize(req: Request, res: Response, next: NextFunction) {
  try {
    const user = req.user!;
    const id = paramString(req.params.id);
    if (!id) throw new AppError(400, 'invalid_id', 'meeting id required');
    const meeting = await meetingService.finalizeMeeting(user.id, id);
    res.json({ meeting });
  } catch (err) { next(err); }
}

export async function updateSegment(req: Request, res: Response, next: NextFunction) {
  try {
    const user = req.user!;
    const id = paramString(req.params.id);
    const segmentId = paramString(req.params.segmentId);
    if (!id || !segmentId) throw new AppError(400, 'invalid_id', 'id required');
    const patch = req.body as { editedText?: string | null; speaker?: string | null };
    const segment = await meetingService.updateSegment(user.id, id, segmentId, patch);
    res.json({ segment });
  } catch (err) { next(err); }
}

export async function updateActionItem(req: Request, res: Response, next: NextFunction) {
  try {
    const user = req.user!;
    const id = paramString(req.params.id);
    const actionItemId = paramString(req.params.actionItemId);
    if (!id || !actionItemId) throw new AppError(400, 'invalid_id', 'id required');
    const patch = req.body as { status?: 'confirmed' | 'dismissed'; owner?: string | null; dueDate?: string | null };
    const actionItem = await meetingService.updateActionItem(user.id, id, actionItemId, patch);
    res.json({ actionItem });
  } catch (err) { next(err); }
}