import { normalizeGoogleSearchTab, type GoogleSearchTab } from "../../shared/google-search-tab";
import { tokenizeQuery } from "../../shared/local-search-log";
import type {
  EvidenceItem,
  LocalHistoryItem,
  ResearchRequest,
  SerpResult,
} from "../../shared/local-ai-protocol";

const SESSION_TRAIL_WINDOW_MS = 30 * 60 * 1000;
const MAX_SESSION_TRAIL = 2;
const MAX_RELEVANT_MATCHES = 2;
const MAX_SERP_CHARS = 900;
const MAX_HISTORY_CHARS = 350;
const MAX_TOTAL_PROMPT_CHARS = 1800;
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
  return results.slice(0, 4).map((r) => {
    const snippet = r.snippet ? `: ${r.snippet.slice(0, 110)}` : "";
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

const TAB_RESULTS_LABEL: Record<GoogleSearchTab, string> = {
  all: "Google Search results",
  news: "Google News results",
  forums: "Google Forums & discussions results",
  shopping: "Google Shopping product results",
};

const TAB_SUMMARY_FOCUS: Record<GoogleSearchTab, string> = {
  all: "Write the summary now, starting directly with the answer.",
  news: "Summarize the key news developments, sources, and dates from the numbered articles, starting directly with the answer.",
  forums: "Summarize the main viewpoints, experiences, and consensus from the numbered forum discussions, starting directly with the answer.",
  shopping: "Summarize the top product options, typical prices, merchants, and key differences from the numbered results, starting directly with the answer.",
};

export const SYSTEM_PROMPT = [
  "Write a concise summary answering the user's Google Search query.",
  "Start directly with the answer; do not include a title, heading, or label such as 'Local AI Overview:'.",
  "Give 1-2 direct sentences plus 3 short '-' bullets (~100 words), grounding facts in the numbered results; cite them inline as [1], [2].",
  "Use history context only if relevant. Plain markdown-lite only, no HTML.",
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

  const tab = normalizeGoogleSearchTab(request.tab);
  const sections: string[] = [`User query: ${request.query.trim().slice(0, 240)}`];
  if (tab !== "all") {
    sections.push(`Search tab: ${tab}`);
  }
  if (serpText) {
    sections.push(`${TAB_RESULTS_LABEL[tab]}:\n${serpText}`);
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
  sections.push(TAB_SUMMARY_FOCUS[tab]);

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
