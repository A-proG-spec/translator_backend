import { z } from 'zod';

export const CreateMeetingSchema = z.object({
  title: z.string().trim().min(1).max(200),
  sourceLang: z.string().regex(/^[a-z]{2,3}$/, 'invalid language code'),
  targetLang: z.string().regex(/^[a-z]{2,3}$/, 'invalid language code'),
}).strict();

export const UpdateMeetingSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
}).strict();

export const ListMeetingsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

export const UpdateSegmentSchema = z.object({
  editedText: z.string().max(5000).nullable().optional(),
  speaker: z.string().trim().max(100).nullable().optional(),
}).strict();

export const UpdateActionItemSchema = z.object({
  status: z.enum(['confirmed', 'dismissed']).optional(),
  owner: z.string().trim().max(100).nullable().optional(),
  dueDate: z.string().date().nullable().optional(),
}).strict();