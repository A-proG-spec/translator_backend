import { tokenize } from './textrank.js';

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export interface MmrCandidate<T> {
  item: T;
  relevance: number;
  text: string;
}

/**
 * Select k diverse items using MMR.
 * lambda=1 → pure relevance; lambda=0 → pure diversity.
 */
export function mmrSelect<T>(candidates: MmrCandidate<T>[], k: number, lambda = 0.7): T[] {
  const selected: MmrCandidate<T>[] = [];
  const remaining = [...candidates];
  const tokenSets = new Map<MmrCandidate<T>, Set<string>>();
  for (const c of candidates) tokenSets.set(c, new Set(tokenize(c.text)));

  while (selected.length < k && remaining.length > 0) {
    let bestIdx = 0;
    let bestScore = -Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const c = remaining[i]!;
      const maxSim = selected.length === 0
        ? 0
        : Math.max(...selected.map((s) => jaccard(tokenSets.get(c)!, tokenSets.get(s)!)));
      const score = lambda * c.relevance - (1 - lambda) * maxSim;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    selected.push(remaining[bestIdx]!);
    remaining.splice(bestIdx, 1);
  }

  return selected.map((s) => s.item);
}