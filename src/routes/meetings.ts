import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireMeetingOwner } from '../middleware/ownership.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  CreateMeetingSchema,
  UpdateMeetingSchema,
  ListMeetingsQuerySchema,
  UpdateSegmentSchema,
  UpdateActionItemSchema,
} from '../controllers/meetingsSchemas.js';
import * as meetingsController from '../controllers/meetingsController.js';

export const meetingsRouter = Router();

meetingsRouter.use(requireAuth);

meetingsRouter.post('/', validateBody(CreateMeetingSchema), meetingsController.create);
meetingsRouter.get('/', validateQuery(ListMeetingsQuerySchema), meetingsController.list);
meetingsRouter.get('/:id', requireMeetingOwner, meetingsController.getOne);
meetingsRouter.patch('/:id', requireMeetingOwner, validateBody(UpdateMeetingSchema), meetingsController.update);
meetingsRouter.delete('/:id', requireMeetingOwner, meetingsController.remove);
meetingsRouter.post('/:id/finalize', requireMeetingOwner, meetingsController.finalize);

meetingsRouter.patch(
  '/:id/segments/:segmentId',
  requireMeetingOwner,
  validateBody(UpdateSegmentSchema),
  meetingsController.updateSegment,
);

meetingsRouter.patch(
  '/:id/action-items/:actionItemId',
  requireMeetingOwner,
  validateBody(UpdateActionItemSchema),
  meetingsController.updateActionItem,
);