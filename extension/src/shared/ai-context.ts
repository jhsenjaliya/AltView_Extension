import type { PageAdContext } from "./ad-types";
import { classifyUrl } from "../content/context-extractor";

const MAX_KEYWORDS = 5;
const MAX_CONTENT_CHARS = 500;
const AI_TIMEOUT_MS = 3000;
const STOP_WORDS = new Set([
  "a","an","the","and","or","but","in","on","at","to","for","of","with",
  "by","from","is","it","as","be","was","are","this","that","not",
]);

function getPageTextSnippet(): string {
  if (typeof document === "undefined") return "";
  const main = document.querySelector("main, article, [role=main]");
  const el = main ?? document.querySelector("body");
  const text = el instanceof HTMLElement ? el.innerText : (el?.textContent ?? "");
  return text.slice(0, MAX_CONTENT_CHARS).trim();
}

function tokenizeToKeywords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP_WORDS.has(t))
    .slice(0, MAX_KEYWORDS);
}

export function extractHeuristicContext(): PageAdContext {
  const title = typeof document !== "undefined" ? document.title : "";
  const url = typeof window !== "undefined" ? window.location.href : "";
  const keywords = tokenizeToKeywords(title);
  const urlClass = classifyUrl(url);

  return {
    keywords,
    topicSummary: title.slice(0, 120),
    urlClass,
    confidence: 0.3,
    tier: "heuristic",
  };
}

async function tryPromptApi(snippet: string, title: string): Promise<PageAdContext | null> {
  const ai = (globalThis as Record<string, unknown>).ai as
    | { languageModel?: { create?: () => Promise<{ prompt: (p: string) => Promise<string> }> } }
    | undefined;

  if (!ai?.languageModel?.create) return null;

  try {
    const session = await Promise.race([
      ai.languageModel.create(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), AI_TIMEOUT_MS)),
    ]);

    const prompt = `Extract exactly 5 ad-targeting keywords and a one-sentence topic summary from this page.\nTitle: ${title}\nContent: ${snippet.slice(0, 400)}\nRespond as JSON only: {"keywords":["k1","k2","k3","k4","k5"],"summary":"one sentence"}`;
    const raw = await Promise.race([
      session.prompt(prompt),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), AI_TIMEOUT_MS)),
    ]);

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.keywords) || typeof parsed.summary !== "string") return null;

    const url = typeof window !== "undefined" ? window.location.href : "";
    return {
      keywords: parsed.keywords.slice(0, MAX_KEYWORDS).map((k: string) => String(k).toLowerCase().slice(0, 40)),
      topicSummary: String(parsed.summary).slice(0, 120),
      urlClass: classifyUrl(url),
      confidence: 0.9,
      tier: "prompt",
    };
  } catch {
    return null;
  }
}

async function trySummarizerApi(snippet: string, title: string): Promise<PageAdContext | null> {
  const ai = (globalThis as Record<string, unknown>).ai as
    | { summarizer?: { create?: () => Promise<{ summarize: (t: string) => Promise<string> }> } }
    | undefined;

  if (!ai?.summarizer?.create) return null;

  try {
    const session = await ai.summarizer.create();
    const summary = await session.summarize(`${title}. ${snippet.slice(0, 300)}`);
    const keywords = tokenizeToKeywords(summary);
    const url = typeof window !== "undefined" ? window.location.href : "";

    return {
      keywords,
      topicSummary: summary.slice(0, 120),
      urlClass: classifyUrl(url),
      confidence: 0.6,
      tier: "summarizer",
    };
  } catch {
    return null;
  }
}

export async function extractPageAdContext(): Promise<PageAdContext> {
  const title = typeof document !== "undefined" ? document.title : "";
  const snippet = getPageTextSnippet();

  const promptResult = await tryPromptApi(snippet, title);
  if (promptResult) return promptResult;

  const summarizerResult = await trySummarizerApi(snippet, title);
  if (summarizerResult) return summarizerResult;

  return extractHeuristicContext();
}
