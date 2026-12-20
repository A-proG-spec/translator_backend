const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with',
  'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'it', 'its',
  'this', 'that', 'these', 'those', 'i', 'you', 'he', 'she', 'we', 'they', 'them',
  'his', 'her', 'our', 'their', 'my', 'your', 'me', 'him', 'us', 'so', 'if', 'then',
  'than', 'too', 'very', 'just', 'can', 'will', 'would', 'could', 'should', 'may',
  'might', 'do', 'does', 'did', 'have', 'has', 'had', 'not', 'no', 'yes', 'about',
  'into', 'over', 'after', 'before', 'up', 'down', 'out', 'off', 'all', 'any', 'some',
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f\u4e00-\u9fff]+/gi, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

export interface TextRankOptions {
  windowSize?: number;
  damping?: number;
  maxIterations?: number;
  tolerance?: number;
}

/**
 * Graph-based keyword extraction (TextRank).
 * Nodes = words, edges = co-occurrence within a sliding window.
 * PageRank is run over the undirected weighted graph.
 */
export function extractKeywords(
  text: string,
  topN = 10,
  opts: TextRankOptions = {},
): Array<{ word: string; score: number }> {
  const { windowSize = 4, damping = 0.85, maxIterations = 50, tolerance = 1e-4 } = opts;
  const tokens = tokenize(text);
  if (tokens.length === 0) return [];

  // build co-occurrence graph
  const graph = new Map<string, Map<string, number>>();
  const addEdge = (a: string, b: string) => {
    if (a === b) return;
    if (!graph.has(a)) graph.set(a, new Map());
    if (!graph.has(b)) graph.set(b, new Map());
    graph.get(a)!.set(b, (graph.get(a)!.get(b) ?? 0) + 1);
    graph.get(b)!.set(a, (graph.get(b)!.get(a) ?? 0) + 1);
  };

  for (let i = 0; i < tokens.length; i++) {
    for (let j = i + 1; j < i + windowSize && j < tokens.length; j++) {
      addEdge(tokens[i]!, tokens[j]!);
    }
  }

  const nodes = Array.from(graph.keys());
  if (nodes.length === 0) return [];

  // PageRank over undirected weighted graph
  const scores = new Map<string, number>();
  for (const n of nodes) scores.set(n, 1 / nodes.length);

  for (let iter = 0; iter < maxIterations; iter++) {
    const next = new Map<string, number>();
    let maxDelta = 0;

    for (const n of nodes) {
      let sum = 0;
      const neighbors = graph.get(n)!;
      for (const [m, weight] of neighbors) {
        const outWeight = Array.from(graph.get(m)!.values()).reduce((a, b) => a + b, 0);
        if (outWeight > 0) sum += (scores.get(m)! * weight) / outWeight;
      }
      const newScore = (1 - damping) / nodes.length + damping * sum;
      next.set(n, newScore);
      maxDelta = Math.max(maxDelta, Math.abs(newScore - scores.get(n)!));
    }

    for (const [k, v] of next) scores.set(k, v);
    if (maxDelta < tolerance) break;
  }

  return Array.from(scores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([word, score]) => ({ word, score }));
}