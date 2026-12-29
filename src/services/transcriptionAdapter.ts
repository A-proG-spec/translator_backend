import { env } from '../config/env.js';

export interface TranscriptSegment {
  seq: number;
  startMs: number;
  endMs: number;
  text: string;
  speaker?: string | null;
}

export interface StreamingTranscriber {
  start(opts: { language: string }): void;
  stop(): void;
  onPartial(cb: (text: string) => void): void;
  onFinal(cb: (segment: TranscriptSegment) => void): void;
  onError(cb: (err: Error) => void): void;
  pushAudio?(chunk: Buffer): void;
}

/**
 * Passthrough adapter — the client sends already-transcribed text.
 * Used in tests and as a fallback when GROQ_API_KEY is not set.
 */
export class PassthroughTranscriber implements StreamingTranscriber {
  private partialCb?: (text: string) => void;
  private finalCb?: (segment: TranscriptSegment) => void;
  private errorCb?: (err: Error) => void;
  private seq = 0;
  private startTime = Date.now();

  start(_opts: { language: string }): void {
    this.seq = 0;
    this.startTime = Date.now();
  }

  stop(): void {}

  onPartial(cb: (text: string) => void): void { this.partialCb = cb; }
  onFinal(cb: (segment: TranscriptSegment) => void): void { this.finalCb = cb; }
  onError(cb: (err: Error) => void): void { this.errorCb = cb; }

  pushFinal(text: string, startMs?: number, endMs?: number): void {
    try {
      const now = Date.now() - this.startTime;
      const seg: TranscriptSegment = {
        seq: this.seq++,
        startMs: startMs ?? now,
        endMs: endMs ?? now + 1000,
        text,
      };
      this.finalCb?.(seg);
    } catch (err) {
      this.errorCb?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  pushPartial(text: string): void {
    this.partialCb?.(text);
  }
}

/**
 * Groq Whisper adapter — receives audio chunks (webm/opus), sends each
 * batch to Groq's Whisper API, and emits transcribed text as final segments.
 */
export class GroqWhisperTranscriber implements StreamingTranscriber {
  private finalCb?: (segment: TranscriptSegment) => void;
  private errorCb?: (err: Error) => void;
  private language = 'en';
  private seq = 0;
  private startTime = Date.now();
  private lastFlushAt = Date.now();
  private audioBuffer: Buffer[] = [];
  private bufferBytes = 0;
  private stopped = false;
  private flushing = false;
  private minChunkMs = 3000;
  private minChunkBytes = 16 * 1024;

  start(opts: { language: string }): void {
    this.seq = 0;
    this.startTime = Date.now();
    this.lastFlushAt = Date.now();
    this.audioBuffer = [];
    this.bufferBytes = 0;
    this.stopped = false;
    this.language = opts.language;
  }

  stop(): void {
    this.stopped = true;
    void this.flush();
  }

  onPartial(_cb: (text: string) => void): void {
    // Groq is batch — no partials; kept for interface compatibility
  }

  onFinal(cb: (segment: TranscriptSegment) => void): void { this.finalCb = cb; }
  onError(cb: (err: Error) => void): void { this.errorCb = cb; }

  pushAudio(chunk: Buffer): void {
    if (this.stopped) return;
    this.audioBuffer.push(chunk);
    this.bufferBytes += chunk.length;

    const elapsed = Date.now() - this.lastFlushAt;
    if (elapsed >= this.minChunkMs || this.bufferBytes >= this.minChunkBytes) {
      void this.flush();
    }
  }

  private async flush(): Promise<void> {
    if (this.flushing) return;
    if (this.audioBuffer.length === 0) return;
    this.flushing = true;

    const audio = Buffer.concat(this.audioBuffer);
    this.audioBuffer = [];
    this.bufferBytes = 0;
    this.lastFlushAt = Date.now();

    const startMs = Date.now() - this.startTime;

    try {
      const text = await this.transcribe(audio);
      if (text.trim().length > 0) {
        const endMs = Date.now() - this.startTime;
        const seg: TranscriptSegment = {
          seq: this.seq++,
          startMs,
          endMs,
          text: text.trim(),
        };
        this.finalCb?.(seg);
      }
    } catch (err) {
      this.errorCb?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.flushing = false;
      if (this.audioBuffer.length > 0 && (this.stopped || this.bufferBytes >= this.minChunkBytes)) {
        void this.flush();
      }
    }
  }

  private async transcribe(audio: Buffer): Promise<string> {
    if (!env.GROQ_API_KEY) throw new Error('GROQ_API_KEY not set');
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(audio)], { type: 'audio/webm' }),
      'audio.webm',
    );
    form.append('model', env.GROQ_WHISPER_MODEL);
    form.append('language', this.language);
    form.append('response_format', 'json');

    const res = await fetch(env.GROQ_API_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`groq whisper ${res.status}: ${body.slice(0, 200)}`);
    }

    const data = (await res.json()) as { text?: string };
    return data.text ?? '';
  }
}

export function createTranscriber(): StreamingTranscriber {
  if (env.NODE_ENV === 'test') return new PassthroughTranscriber();
  if (env.GROQ_API_KEY) return new GroqWhisperTranscriber();
  return new PassthroughTranscriber();
}