import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { validateQuery } from '../middleware/validate.js';
import { SearchQuerySchema } from '../controllers/searchSchemas.js';
import * as searchController from '../controllers/searchController.js';

export const searchRouter = Router();

searchRouter.use(requireAuth);
searchRouter.get('/', validateQuery(SearchQuerySchema), searchController.search);