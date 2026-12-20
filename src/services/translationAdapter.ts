import { env } from '../config/env.js';

export interface Translator {
  translate(text: string, from: string, to: string): Promise<string>;
}

export class LocalTranslator implements Translator {
  async translate(text: string, from: string, to: string): Promise<string> {
    if (from === to) return text;
    const res = await fetch(`${env.TRANSLATOR_URL}/translate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: text, source: from, target: to, format: 'text' }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`translator ${res.status}`);
    const data = (await res.json()) as { translatedText: string };
    return data.translatedText;
  }
}

export class MockTranslator implements Translator {
  async translate(text: string, _from: string, to: string): Promise<string> {
    return `[${to}] ${text}`;
  }
}

export const translator: Translator =
  env.NODE_ENV === 'test' ? new MockTranslator() : new LocalTranslator();