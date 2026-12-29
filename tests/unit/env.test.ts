import { describe, it, expect } from 'vitest';
import { EnvSchema, env } from '../../src/config/env.js';
import {
  createTranscriber,
  GroqWhisperTranscriber,
  PassthroughTranscriber,
} from '../../src/services/transcriptionAdapter.js';

const baseEnv = {
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/live_meeting_test?schema=public',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
};

describe('env schema', () => {
  it('parses without GROQ_API_KEY and keeps Groq defaults', () => {
    const parsed = EnvSchema.safeParse(baseEnv);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.GROQ_API_KEY).toBeUndefined();
    expect(parsed.data.GROQ_WHISPER_MODEL).toBe('whisper-large-v3');
    expect(parsed.data.GROQ_API_URL).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
  });

  it('parses when GROQ_API_KEY is provided', () => {
    const parsed = EnvSchema.safeParse({ ...baseEnv, GROQ_API_KEY: 'test-key' });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.GROQ_API_KEY).toBe('test-key');
  });
});

describe('createTranscriber', () => {
  it('uses PassthroughTranscriber in test env', () => {
    expect(createTranscriber()).toBeInstanceOf(PassthroughTranscriber);
  });

  it('GroqWhisperTranscriber reports missing GROQ_API_KEY', async () => {
    const previous = env.GROQ_API_KEY;
    env.GROQ_API_KEY = undefined;
    try {
      const transcriber = new GroqWhisperTranscriber();
      const error = await new Promise<Error>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('timeout waiting for transcriber error')), 3000);
        transcriber.onError((err) => {
          clearTimeout(timeout);
          resolve(err);
        });
        transcriber.start({ language: 'en' });
        transcriber.pushAudio(Buffer.alloc(16 * 1024, 1));
      });
      expect(error.message).toBe('GROQ_API_KEY not set');
    } finally {
      env.GROQ_API_KEY = previous;
    }
  });
});
