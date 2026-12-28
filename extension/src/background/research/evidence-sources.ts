import { getSearchLog, tokenizeQuery } from "../../shared/local-search-log";
import type {
  EvidenceItem,
  EvidenceSource,
  LocalHistoryItem,
  ResearchRequest,
} from "../../shared/local-ai-protocol";

const CHROME_HISTORY_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
const CHROME_HISTORY_MAX_RESULTS = 15;

const NOISY_PATH_RE = /\/(login|signin|sign-in|logout|oauth|auth|sso|account|checkout|cart)\b/i;
const GENERIC_INTENT_WORDS = new Set([
  "best", "vs", "versus", "compare", "comparison", "review", "reviews",
  "guide", "tutorial", "price", "pricing", "cost", "alternative", "alternatives",
  "error", "fix", "pros", "cons", "worth", "should", "difference",
]);

export function isNoisyHistoryUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return true;
    if (/^(www\.)?google\./i.test(url.hostname) && (url.pathname.startsWith("/search") || url.pathname === "/url")) {
      return true;
    }
    if (NOISY_PATH_RE.test(url.pathname)) return true;
    return false;
  } catch {
    return true;
  }
}

export function createGoogleSerpSource(): EvidenceSource {
  return {
    id: "google-serp",
    kind: "serp",
    async gather(request: ResearchRequest): Promise<EvidenceItem[]> {
      const items: EvidenceItem[] = [];
      for (const result of request.serpResults.slice(0, 8)) {
        items.push({ kind: "serp", result });
      }
      for (const question of request.paaQuestions.slice(0, 4)) {
        items.push({ kind: "paa", question });
      }
      return items;
    },
  };
}

export interface LocalHistorySourceDeps {
  hasHistoryPermission?: () => Promise<boolean>;
  searchChromeHistory?: (query: chrome.history.HistoryQuery) => Promise<chrome.history.HistoryItem[]>;
  now?: () => number;
}

async function defaultHasHistoryPermission(): Promise<boolean> {
  try {
    if (typeof chrome === "undefined" || !chrome.permissions?.contains) return false;
    return await chrome.permissions.contains({ permissions: ["history"] });
  } catch {
    return false;
  }
}

async function defaultSearchChromeHistory(
  query: chrome.history.HistoryQuery,
): Promise<chrome.history.HistoryItem[]> {
  try {
    if (typeof chrome === "undefined" || !chrome.history?.search) return [];
    return await chrome.history.search(query);
  } catch {
    return [];
  }
}

export function createLocalHistorySource(deps: LocalHistorySourceDeps = {}): EvidenceSource {
  const hasPermission = deps.hasHistoryPermission ?? defaultHasHistoryPermission;
  const searchHistory = deps.searchChromeHistory ?? defaultSearchChromeHistory;
  const nowFn = deps.now ?? (() => Date.now());

  return {
    id: "local-history",
    kind: "local-history",
    async gather(request: ResearchRequest, signal: AbortSignal): Promise<EvidenceItem[]> {
      if (!request.useHistory || request.incognito || signal.aborted) {
        return [];
      }

      const now = nowFn();
      const items: LocalHistoryItem[] = [];
      const currentQueryNorm = request.query.trim().toLowerCase().replace(/\s+/g, " ");

      // 1. AltView's own local search & click log
      const searchLog = await getSearchLog({ now, incognito: false });
      for (const entry of searchLog) {
        if (entry.query.trim().toLowerCase().replace(/\s+/g, " ") === currentQueryNorm) continue;
        items.push({
          label: entry.query,
          source: "search-log",
          timestamp: entry.timestamp,
          tokens: entry.normalizedTokens,
          clickCount: entry.clickedResults.length,
          clickedTitles: entry.clickedResults.map((c) => `${c.title} (${c.domain})`),
        });
      }

      // 2. Optional Chrome browsing history (only when optional permission is granted)
      if (!signal.aborted && (await hasPermission())) {
        const allTokens = tokenizeQuery(request.query);
        const distinctive = allTokens.filter((t) => !GENERIC_INTENT_WORDS.has(t));
        const keywords = (distinctive.length > 0 ? distinctive : allTokens).slice(0, 2);
        const searchText = keywords.join(" ");
        if (searchText) {
          const serpUrls = new Set(request.serpResults.map((r) => r.url));
          const historyEntries = await searchHistory({
            text: searchText,
            startTime: now - CHROME_HISTORY_LOOKBACK_MS,
            maxResults: CHROME_HISTORY_MAX_RESULTS,
          });
          for (const entry of historyEntries) {
            if (!entry.url || !entry.title || isNoisyHistoryUrl(entry.url)) continue;
            if (serpUrls.has(entry.url)) continue;
            let domain = "";
            try {
              domain = new URL(entry.url).hostname.replace(/^www\./i, "");
            } catch {
              continue;
            }
            const cleanTitle = entry.title.replace(/\s+/g, " ").trim().slice(0, 120);
            if (!cleanTitle) continue;
            items.push({
              label: `${cleanTitle} (${domain})`,
              source: "chrome-history",
              timestamp: entry.lastVisitTime ?? now,
              domain,
              tokens: tokenizeQuery(`${cleanTitle} ${domain}`),
              clickCount: 0,
              visitCount: entry.visitCount ?? 1,
            });
          }
        }
      }

      return items.map((item) => ({ kind: "local-history" as const, item }));
    },
  };
}
