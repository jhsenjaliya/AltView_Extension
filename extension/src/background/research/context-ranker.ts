import { tokenizeQuery } from "../../shared/local-search-log";
import type {
  EvidenceItem,
  LocalHistoryItem,
  ResearchRequest,
  SerpResult,
} from "../../shared/local-ai-protocol";

const SESSION_TRAIL_WINDOW_MS = 30 * 60 * 1000;
const MAX_SESSION_TRAIL = 3;
const MAX_RELEVANT_MATCHES = 3;
const MAX_SERP_CHARS = 1800;
const MAX_HISTORY_CHARS = 700;
const MAX_TOTAL_PROMPT_CHARS = 3600;
const DAY_MS = 24 * 60 * 60 * 1000;

export function rankHistoryItems(
  query: string,
  items: LocalHistoryItem[],
  now: number = Date.now(),
): { sessionTrail: LocalHistoryItem[]; relevantMatches: LocalHistoryItem[] } {
  const queryTokens = new Set(tokenizeQuery(query));

  // Recent session trail: searches from the last 30 minutes
  const sessionTrail = items
    .filter((item) => item.source === "search-log" && now - item.timestamp <= SESSION_TRAIL_WINDOW_MS)
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, MAX_SESSION_TRAIL);

  const trailLabels = new Set(sessionTrail.map((i) => i.label.toLowerCase()));

  // Score remaining items by keyword overlap * recency decay + click/visit boost
  const scored: Array<{ item: LocalHistoryItem; score: number }> = [];
  if (queryTokens.size > 0) {
    for (const item of items) {
      if (trailLabels.has(item.label.toLowerCase())) continue;
      let overlap = 0;
      for (const token of item.tokens) {
        if (queryTokens.has(token)) overlap++;
      }
      if (overlap === 0) continue;

      const ageDays = Math.max(0, (now - item.timestamp) / DAY_MS);
      const recency = 1 / (1 + ageDays / 7);
      const engagementBoost = 1 + Math.min(0.6, item.clickCount * 0.2 + ((item.visitCount ?? 1) - 1) * 0.05);
      const overlapRatio = overlap / Math.max(1, queryTokens.size);
      const score = (overlap + overlapRatio) * recency * engagementBoost;
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const relevantMatches = scored.slice(0, MAX_RELEVANT_MATCHES).map((s) => s.item);

  return { sessionTrail, relevantMatches };
}

function truncateToBudget(lines: string[], maxChars: number): string {
  const out: string[] = [];
  let used = 0;
  for (const line of lines) {
    const extra = (out.length > 0 ? 1 : 0) + line.length;
    if (used + extra > maxChars) break;
    out.push(line);
    used += extra;
  }
  return out.join("\n");
}

function formatSerpLines(results: SerpResult[]): string[] {
  return results.slice(0, 6).map((r) => {
    const snippet = r.snippet ? `: ${r.snippet.slice(0, 160)}` : "";
    return `[${r.index}] ${r.title} (${r.domain})${snippet}`;
  });
}

function formatHistoryLines(items: LocalHistoryItem[]): string[] {
  return items.map((item) => {
    const clicks = item.clickedTitles?.length
      ? ` — clicked: ${item.clickedTitles.slice(0, 2).join("; ")}`
      : "";
    const tag = item.source === "search-log" ? "past search" : "visited page";
    return `- (${tag}) ${item.label}${clicks}`;
  });
}

export const SYSTEM_PROMPT = [
  "You are an on-device research assistant writing a concise Local AI Overview beside Google Search results.",
  "Rules:",
  "1. Ground factual claims in the numbered search results below and cite them inline as [1], [2], etc.",
  "2. Write 1-2 sentences giving a direct answer, followed by 3-5 short bullet points highlighting key takeaways, trade-offs, or next steps (~120-180 words total).",
  "3. If user history context is provided, use it ONLY when genuinely relevant to personalize framing or comparisons; never force-mention unrelated history.",
  "4. If the provided results are insufficient for a claim, say so briefly instead of guessing.",
  "5. Output plain markdown-lite text only (paragraphs, '-' bullets, **bold**, and [1] citations). Never output HTML.",
].join("\n");

export function buildResearchPrompts(
  request: ResearchRequest,
  evidence: EvidenceItem[],
  now: number = Date.now(),
): { systemPrompt: string; userPrompt: string; usedHistory: LocalHistoryItem[] } {
  const serpResults: SerpResult[] = [];
  const paaQuestions: string[] = [];
  const historyItems: LocalHistoryItem[] = [];
  const remoteItems: Array<{ provider: string; title: string; snippet: string }> = [];

  for (const ev of evidence) {
    if (ev.kind === "serp") serpResults.push(ev.result);
    else if (ev.kind === "paa") paaQuestions.push(ev.question);
    else if (ev.kind === "local-history") historyItems.push(ev.item);
    else if (ev.kind === "remote") remoteItems.push(ev);
  }

  const serpText = truncateToBudget(formatSerpLines(serpResults), MAX_SERP_CHARS);

  const { sessionTrail, relevantMatches } = request.useHistory && !request.incognito
    ? rankHistoryItems(request.query, historyItems, now)
    : { sessionTrail: [], relevantMatches: [] };
  const usedHistory = [...sessionTrail, ...relevantMatches];

  const historyLines: string[] = [];
  if (sessionTrail.length > 0) {
    historyLines.push("Recent searches (current session):");
    historyLines.push(...formatHistoryLines(sessionTrail));
  }
  if (relevantMatches.length > 0) {
    historyLines.push("Related past searches & pages:");
    historyLines.push(...formatHistoryLines(relevantMatches));
  }
  const historyText = truncateToBudget(historyLines, MAX_HISTORY_CHARS);

  const sections: string[] = [`User query: ${request.query.trim().slice(0, 240)}`];
  if (serpText) {
    sections.push(`Google Search results:\n${serpText}`);
  }
  if (paaQuestions.length > 0) {
    sections.push(`People also ask:\n${paaQuestions.slice(0, 4).map((q) => `- ${q}`).join("\n")}`);
  }
  if (remoteItems.length > 0) {
    const remoteText = truncateToBudget(
      remoteItems.map((r) => `- [${r.provider}] ${r.title}: ${r.snippet}`),
      1500,
    );
    if (remoteText) sections.push(`Additional sources:\n${remoteText}`);
  }
  if (historyText) {
    sections.push(`User's local context (use only if relevant):\n${historyText}`);
  }
  sections.push("Write the Local AI Overview now.");

  let userPrompt = sections.join("\n\n");
  const maxUserChars = Math.max(500, MAX_TOTAL_PROMPT_CHARS - SYSTEM_PROMPT.length);
  if (userPrompt.length > maxUserChars) {
    userPrompt = userPrompt.slice(0, maxUserChars);
  }

  return {
    systemPrompt: SYSTEM_PROMPT,
    userPrompt,
    usedHistory,
  };
}
