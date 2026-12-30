import type { GoogleSearchTab } from "./google-search-tab";
import type { Availability } from "./language-model";

export const LOCAL_AI_PORT_NAME = "altview-local-ai-overview";

export interface SerpResult {
  index: number;
  title: string;
  url: string;
  domain: string;
  snippet: string;
}

export interface ClickedResult {
  title: string;
  domain: string;
  url: string;
}

export interface SearchLogEntry {
  id: string;
  query: string;
  normalizedTokens: string[];
  timestamp: number;
  clickedResults: ClickedResult[];
}

export interface LocalHistoryItem {
  label: string;
  source: "search-log" | "chrome-history";
  timestamp: number;
  domain?: string;
  tokens: string[];
  clickCount: number;
  visitCount?: number;
  clickedTitles?: string[];
}

export interface ResearchRequest {
  requestId: string;
  query: string;
  tab?: GoogleSearchTab;
  serpResults: SerpResult[];
  paaQuestions: string[];
  useHistory: boolean;
  incognito?: boolean;
}

export type EvidenceItem =
  | {
      kind: "serp";
      result: SerpResult;
    }
  | {
      kind: "paa";
      question: string;
    }
  | {
      kind: "local-history";
      item: LocalHistoryItem;
    }
  | {
      kind: "remote";
      provider: string;
      title: string;
      url?: string;
      snippet: string;
    };

export interface EvidenceSource {
  readonly id: string;
  readonly kind: "serp" | "local-history" | "remote";
  gather(request: ResearchRequest, signal: AbortSignal): Promise<EvidenceItem[]>;
}

export interface ModelRunSession {
  promptStreaming(input: string, signal: AbortSignal): AsyncIterable<{ delta: string; fullText: string }>;
  clone?(signal?: AbortSignal): Promise<ModelRunSession>;
  destroy(): void;
}

export interface ModelRunner {
  availability(): Promise<Availability>;
  createSession(systemPrompt: string, signal: AbortSignal): Promise<ModelRunSession>;
}

export interface ContextSummaryItem {
  label: string;
  source: "search-log" | "chrome-history";
  timestamp: number;
}

export type LocalAiClientMessage =
  | {
      type: "START";
      requestId: string;
      query: string;
      tab?: GoogleSearchTab;
      serpResults: SerpResult[];
      paaQuestions: string[];
      useHistory: boolean;
      incognito?: boolean;
    }
  | {
      type: "PREPARE_CONTEXT";
      requestId: string;
      query: string;
      tab?: GoogleSearchTab;
      serpResults: SerpResult[];
      paaQuestions: string[];
      useHistory: boolean;
      incognito?: boolean;
    }
  | {
      type: "FOLLOW_UP";
      requestId: string;
      message: string;
      /** Used to re-seed a fresh session if the MV3 service worker suspended between turns. */
      priorContext?: {
        query: string;
        overviewText: string;
        serpResults: SerpResult[];
      };
    }
  | {
      type: "ABORT";
      requestId: string;
    }
  | {
      type: "OPEN_SETTINGS";
      section?: "local-ai-overview";
    };

export type LocalAiServerMessage =
  | {
      type: "AVAILABILITY";
      state: Availability;
      historyConnected?: boolean;
      downloadProgress?: number;
    }
  | {
      type: "CONTEXT_SUMMARY";
      requestId: string;
      serpCount: number;
      historyItems: ContextSummaryItem[];
      historyConnected: boolean;
      usedHistory: boolean;
    }
  | {
      type: "PREPARED_PROMPT";
      requestId: string;
      systemPrompt: string;
      userPrompt: string;
      serpCount: number;
      historyItems: ContextSummaryItem[];
      historyConnected: boolean;
      usedHistory: boolean;
    }
  | {
      type: "STATUS";
      requestId: string;
      phase: "checking" | "loading" | "synthesizing";
      message: string;
    }
  | {
      type: "CHUNK";
      requestId: string;
      delta: string;
      fullText: string;
    }
  | {
      type: "DONE";
      requestId: string;
    }
  | {
      type: "ERROR";
      requestId: string;
      code: "UNAVAILABLE" | "ABORTED" | "MODEL_ERROR" | "NO_SESSION";
      message: string;
    };
