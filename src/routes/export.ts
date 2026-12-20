// routes/export.ts
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireMeetingOwner } from '../middleware/ownership.js';
import * as exportController from '../controllers/exportController.js';

export const exportRouter = Router();

exportRouter.use(requireAuth);
exportRouter.get('/:id', requireMeetingOwner, exportController.exportMeeting);