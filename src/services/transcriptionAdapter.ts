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
}

/**
 * Placeholder adapter — replace with whisper.cpp / faster-whisper / Groq integration.
 * For now, generates a final segment per received text chunk from the client.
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

  /** Called by the WS layer when the client sends a finalized text chunk. */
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