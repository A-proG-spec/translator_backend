export interface ActionItemCandidate {
  text: string;
  owner?: string;
  dueDate?: string; // ISO date
  confidence: number;
  segmentId?: string;
}

const CUE_PATTERNS: RegExp[] = [
  /\b(action item|todo|to-do|follow[- ]?up|next step)\b/i,
  /\b(will|shall|should|need(s)? to|must)\s+(send|do|check|prepare|review|update|share|create|schedule|book|call|email|contact|finish|complete)\b/i,
  /\bI(?:'ll| will)\s+[a-z]/i,
  /\b(he|she|they|we)(?:'ll| will)\s+[a-z]/i,
  /\bby\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|eod|tomorrow|next week|end of (the )?(day|week|month))\b/i,
  /\bassign(ed)?\s+to\b/i,
];

const OWNER_PATTERN = /\b([A-Z][a-z]+)\s+will\s+([a-z].+)/;
const I_WILL_PATTERN = /\bI(?:'ll| will)\s+([a-z].+)/i;

const DUE_PATTERNS: Array<{ re: RegExp; resolve: (m: RegExpMatchArray, now: Date) => Date }> = [
  { re: /\bby\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i, resolve: (m, now) => nextWeekday(now, m[1]!) },
  { re: /\bby\s+tomorrow\b/i, resolve: (_m, now) => addDays(now, 1) },
  { re: /\bby\s+next week\b/i, resolve: (_m, now) => addDays(now, 7) },
  { re: /\bby\s+eod\b/i, resolve: (_m, now) => now },
  { re: /\b(\d{4}-\d{2}-\d{2})\b/, resolve: (m) => new Date(`${m[1]}T00:00:00Z`) },
];

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function nextWeekday(now: Date, name: string): Date {
  const target = WEEKDAYS.indexOf(name.toLowerCase());
  if (target < 0) return now;
  const d = new Date(now);
  const diff = (target - d.getUTCDay() + 7) % 7 || 7;
  d.setUTCDate(d.getUTCDate() + diff);
  return d;
}

function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setUTCDate(r.getUTCDate() + n);
  return r;
}

function extractOwner(text: string, currentSpeaker?: string | null): string | undefined {
  const m = OWNER_PATTERN.exec(text);
  if (m) return m[1];
  if (I_WILL_PATTERN.test(text) && currentSpeaker) return currentSpeaker;
  return undefined;
}

function extractDueDate(text: string, now: Date): string | undefined {
  for (const { re, resolve } of DUE_PATTERNS) {
    const m = re.exec(text);
    if (m) return resolve(m, now).toISOString().slice(0, 10);
  }
  return undefined;
}

export function extractActionItems(
  text: string,
  opts: { speaker?: string | null; segmentId?: string; now?: Date } = {},
): ActionItemCandidate[] {
  const now = opts.now ?? new Date();
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const out: ActionItemCandidate[] = [];

  for (const s of sentences) {
    const cues = CUE_PATTERNS.filter((re) => re.test(s)).length;
    if (cues === 0) continue;

    const owner = extractOwner(s, opts.speaker);
    const dueDate = extractDueDate(s, now);
    const confidence = Math.min(1, 0.4 + 0.2 * cues + (owner ? 0.2 : 0) + (dueDate ? 0.2 : 0));

    out.push({ text: s.trim(), owner, dueDate, confidence, segmentId: opts.segmentId });
  }

  return out;
}

/** Deterministic dedup key: normalized text + meeting (caller scopes by meeting). */
export function actionDedupKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}