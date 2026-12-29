import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { logger } from '../utils/logger.js';
import { generateSummaryForMeeting } from './summaryService.js';

export async function createMeeting(
  userId: string,
  input: { title: string; sourceLang: string; targetLang: string },
) {
  return prisma.meeting.create({
    data: {
      userId,
      title: input.title,
      sourceLang: input.sourceLang,
      targetLang: input.targetLang,
      status: 'recording',
    },
  });
}

export async function listMeetings(userId: string, limit: number, offset: number) {
  const [items, total] = await Promise.all([
    prisma.meeting.findMany({
      where: { userId },
      orderBy: { startedAt: 'desc' },
      take: limit,
      skip: offset,
      select: {
        id: true, title: true, sourceLang: true, targetLang: true,
        status: true, startedAt: true, endedAt: true,
      },
    }),
    prisma.meeting.count({ where: { userId } }),
  ]);
  return { items, total, limit, offset };
}

export async function getMeeting(userId: string, meetingId: string) {
  const meeting = await prisma.meeting.findFirst({
    where: { id: meetingId, userId },
    include: {
      segments: { orderBy: { seq: 'asc' } },
      summary: true,
      actionItems: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!meeting) throw new AppError(404, 'not_found', 'meeting not found');
  return meeting;
}

export async function updateMeeting(userId: string, meetingId: string, title: string) {
  const result = await prisma.meeting.updateMany({
    where: { id: meetingId, userId },
    data: { title },
  });
  if (result.count === 0) throw new AppError(404, 'not_found', 'meeting not found');
  return getMeeting(userId, meetingId);
}

export async function deleteMeeting(userId: string, meetingId: string) {
  const result = await prisma.meeting.deleteMany({
    where: { id: meetingId, userId },
  });
  if (result.count === 0) throw new AppError(404, 'not_found', 'meeting not found');
}

/** Finalize a meeting: guarded state transition, summary generation, then completion. */
export async function finalizeMeeting(userId: string, meetingId: string) {
  const started = await prisma.meeting.updateMany({
    where: { id: meetingId, userId, status: 'recording' },
    data: { status: 'finalizing' },
  });
  if (started.count === 0) {
    throw new AppError(409, 'invalid_state', 'meeting not in recording state');
  }

  /*
   * Tradeoff: summary failure is logged, not propagated, so the meeting is completed
   * with summary: null rather than stuck in 'finalizing'. Clients must tolerate
   * summary === null on completed meetings. If strict behavior is ever needed,
   * switch to leaving status 'finalizing' on failure and expose a retry endpoint.
   */
  try {
    await generateSummaryForMeeting(meetingId);
  } catch (err) {
    logger.error({ err, meetingId }, 'summary generation failed during finalize');
  }

  const completed = await prisma.meeting.updateMany({
    where: { id: meetingId, userId, status: 'finalizing' },
    data: { status: 'completed', endedAt: new Date() },
  });
  if (completed.count === 0) {
    throw new AppError(409, 'invalid_state', 'meeting could not be completed');
  }

  return getMeeting(userId, meetingId);
}

export async function updateSegment(
  userId: string,
  meetingId: string,
  segmentId: string,
  patch: { editedText?: string | null; speaker?: string | null },
) {
  // verify ownership via join
  const segment = await prisma.segment.findFirst({
    where: { id: segmentId, meeting: { id: meetingId, userId } },
  });
  if (!segment) throw new AppError(404, 'not_found', 'segment not found');

  const data: Record<string, unknown> = {};
  if (patch.editedText !== undefined) {
    data.editedText = patch.editedText;
    // Mark edited only when a non-null editedText differs from originalText;
    // clearing it (null) or restoring the original text clears the flag.
    data.isEdited = patch.editedText != null && patch.editedText !== segment.originalText;
  }
  if (patch.speaker !== undefined) data.speaker = patch.speaker;

  return prisma.segment.update({ where: { id: segmentId }, data });
}

export async function updateActionItem(
  userId: string,
  meetingId: string,
  actionItemId: string,
  patch: { status?: 'confirmed' | 'dismissed'; owner?: string | null; dueDate?: string | null },
) {
  const item = await prisma.actionItem.findFirst({
    where: { id: actionItemId, meeting: { id: meetingId, userId } },
  });
  if (!item) throw new AppError(404, 'not_found', 'action item not found');

  const data: Record<string, unknown> = {};
  if (patch.status !== undefined) {
    // only allow suggested → confirmed|dismissed
    if (item.status !== 'suggested') {
      throw new AppError(409, 'invalid_state', 'action item already decided');
    }
    data.status = patch.status;
  }
  if (patch.owner !== undefined) data.owner = patch.owner;
  if (patch.dueDate !== undefined) {
    data.dueDate = patch.dueDate ? new Date(`${patch.dueDate}T00:00:00Z`) : null;
  }

  return prisma.actionItem.update({ where: { id: actionItemId }, data });
}