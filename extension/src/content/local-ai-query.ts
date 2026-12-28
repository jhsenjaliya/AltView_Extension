import { tokenizeQuery } from "../shared/local-search-log";

const RECENT_THREAD_WINDOW_MS = 15 * 60 * 1000;

const RESEARCH_SIGNALS = new Set([
  "how",
  "why",
  "what",
  "which",
  "when",
  "where",
  "who",
  "vs",
  "versus",
  "best",
  "compare",
  "comparison",
  "review",
  "reviews",
  "price",
  "pricing",
  "cost",
  "alternative",
  "alternatives",
  "error",
  "fix",
  "guide",
  "tutorial",
  "pros",
  "cons",
  "worth",
  "should",
  "difference",
]);

const BARE_URL_RE = /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i;

export function extractSearchQuery(doc: Document): string | null {
  try {
    const url = new URL(doc.location?.href ?? "");
    const param = url.searchParams.get("q")?.trim();
    if (param) return param;
  } catch {
    // Ignore non-parseable URLs in fixtures
  }
  const input = doc.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    'textarea[name="q"], input[name="q"]',
  );
  const value = input?.value?.trim();
  return value || null;
}

export function classifyQueryTrigger(
  query: string,
  recentQueries: Array<{ query: string; timestamp: number }> = [],
  now: number = Date.now(),
): "auto" | "manual" {
  const trimmed = query.trim();
  if (!trimmed) return "manual";
  if (BARE_URL_RE.test(trimmed)) return "manual";

  if (trimmed.includes("?")) return "auto";

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 3) return "auto";

  const lowerWords = words.map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ""));
  if (lowerWords.some((w) => RESEARCH_SIGNALS.has(w))) return "auto";

  // Check whether this short query continues a recent research thread (within 15 min)
  const currentTokens = new Set(tokenizeQuery(trimmed));
  if (currentTokens.size > 0 && recentQueries.length > 0) {
    for (const prev of recentQueries) {
      if (now - prev.timestamp > RECENT_THREAD_WINDOW_MS) continue;
      if (prev.query.trim().toLowerCase() === trimmed.toLowerCase()) continue;
      const prevTokens = tokenizeQuery(prev.query);
      if (prevTokens.some((t) => currentTokens.has(t))) {
        return "auto";
      }
    }
  }

  return "manual";
}
