/**
 * context-extractor.ts
 *
 * Privacy-safe page context extraction for content requests.
 * Implements FR-011 / FR-012: sends only normalized context,
 * never raw DOM fragments or user input field values.
 *
 * DOM access is limited to:
 *   - document.title
 *   - document.documentElement.lang
 *   - window.location
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type UrlClass =
  | "search"
  | "shopping"
  | "docs"
  | "news"
  | "social"
  | "other";

export type UserIntentHint =
  | "browsing"
  | "searching"
  | "shopping"
  | "reading"
  | "socializing";

export interface PageContext {
  urlClass: UrlClass;
  domain: string;
  titleTokens: string[];
  queryTokens: string[];
  language: string;
  userIntentHints: UserIntentHint[];
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_TITLE_TOKENS = 5;
const MAX_QUERY_TOKENS = 3;
const MAX_TOKEN_LENGTH = 40;
const MAX_DOMAIN_LENGTH = 253;

const SEARCH_QUERY_PARAMS = ["q", "query", "search", "s"];

/** Common English stop words stripped from title tokenization. */
const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "but",
  "in",
  "on",
  "at",
  "to",
  "for",
  "of",
  "with",
  "by",
  "from",
  "is",
  "it",
  "as",
  "be",
  "was",
  "are",
  "were",
  "been",
  "this",
  "that",
  "not",
  "no",
  "so",
  "if",
  "its",
  "my",
  "your",
  "we",
  "our",
  "us",
  "do",
  "does",
  "did",
  "has",
  "have",
  "had",
  "will",
  "would",
  "can",
  "could",
  "should",
  "may",
  "might",
]);

// ---------------------------------------------------------------------------
// Domain / URL classification heuristics
// ---------------------------------------------------------------------------

const SEARCH_DOMAINS = [
  "google",
  "bing",
  "duckduckgo",
  "yahoo",
  "baidu",
  "yandex",
  "ecosia",
  "brave",
  "startpage",
];

const SHOPPING_DOMAINS = [
  "amazon",
  "ebay",
  "walmart",
  "target",
  "etsy",
  "shopify",
  "bestbuy",
  "aliexpress",
];

const DOCS_DOMAINS = [
  "docs.google",
  "notion",
  "confluence",
  "readthedocs",
  "devdocs",
  "developer.mozilla",
  "stackoverflow",
  "github",
  "gitlab",
  "medium",
  "dev.to",
  "wikipedia",
];

const NEWS_DOMAINS = [
  "cnn",
  "bbc",
  "reuters",
  "nytimes",
  "theguardian",
  "aljazeera",
  "apnews",
  "news.google",
  "news.yahoo",
  "washingtonpost",
  "foxnews",
  "nbcnews",
];

const SOCIAL_DOMAINS = [
  "twitter",
  "x.com",
  "facebook",
  "instagram",
  "reddit",
  "linkedin",
  "tiktok",
  "mastodon",
  "threads",
  "bluesky",
  "youtube",
];

function domainMatchesAny(domain: string, list: string[]): boolean {
  const lower = domain.toLowerCase();
  return list.some((d) => lower.includes(d));
}

// ---------------------------------------------------------------------------
// Exported helpers
// ---------------------------------------------------------------------------

/**
 * Classify a URL string into a UrlClass category using domain and path
 * heuristics. No network requests are made.
 */
export function classifyUrl(url: string): UrlClass {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "other";
  }

  const domain = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();

  // Search engines (also check for /search path as a fallback)
  if (
    domainMatchesAny(domain, SEARCH_DOMAINS) ||
    path.startsWith("/search")
  ) {
    return "search";
  }

  if (domainMatchesAny(domain, SHOPPING_DOMAINS) || path.includes("/shop")) {
    return "shopping";
  }

  if (domainMatchesAny(domain, NEWS_DOMAINS) || path.startsWith("/news")) {
    return "news";
  }

  if (domainMatchesAny(domain, SOCIAL_DOMAINS)) {
    return "social";
  }

  if (
    domainMatchesAny(domain, DOCS_DOMAINS) ||
    path.startsWith("/docs") ||
    path.startsWith("/wiki")
  ) {
    return "docs";
  }

  return "other";
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Strip `www.` prefix and return the bare hostname.
 */
function stripWww(hostname: string): string {
  return hostname.replace(/^www\./i, "");
}

/**
 * Tokenize a title string into at most `MAX_TITLE_TOKENS` meaningful words.
 * Strips stop words and limits individual token length.
 */
function tokenizeTitle(title: string): string[] {
  if (!title) return [];

  const tokens = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t))
    .map((t) => t.slice(0, MAX_TOKEN_LENGTH));

  return tokens.slice(0, MAX_TITLE_TOKENS);
}

/**
 * Extract search query tokens from URL search parameters.
 * Looks for common query param names and returns at most
 * `MAX_QUERY_TOKENS` tokens.
 */
function extractQueryTokens(url: URL): string[] {
  for (const param of SEARCH_QUERY_PARAMS) {
    const value = url.searchParams.get(param);
    if (value) {
      const tokens = value
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .filter((t) => t.length > 0)
        .map((t) => t.slice(0, MAX_TOKEN_LENGTH));

      return tokens.slice(0, MAX_QUERY_TOKENS);
    }
  }
  return [];
}

/**
 * Derive user intent hints from the URL class and whether a search query
 * is present.
 */
function deriveIntentHints(
  urlClass: UrlClass,
  hasQuery: boolean,
): UserIntentHint[] {
  const hints: UserIntentHint[] = [];

  switch (urlClass) {
    case "search":
      hints.push("searching");
      break;
    case "shopping":
      hints.push("shopping");
      break;
    case "docs":
      hints.push("reading");
      break;
    case "news":
      hints.push("reading");
      break;
    case "social":
      hints.push("socializing");
      break;
    default:
      hints.push("browsing");
  }

  // If there is a query present and intent is not already "searching", add it.
  if (hasQuery && !hints.includes("searching")) {
    hints.push("searching");
  }

  return hints;
}

// ---------------------------------------------------------------------------
// Main extraction
// ---------------------------------------------------------------------------

/**
 * Extract a minimal, privacy-safe PageContext from the current page.
 *
 * Only reads `document.title`, `document.documentElement.lang`, and
 * `window.location`. Never accesses raw DOM content or user input fields.
 */
export function extractPageContext(): PageContext {
  const loc = window.location;
  let parsed: URL;
  try {
    parsed = new URL(loc.href);
  } catch {
    parsed = new URL("https://unknown");
  }

  const domain = stripWww(parsed.hostname);
  const urlClass = classifyUrl(loc.href);
  const titleTokens = tokenizeTitle(document.title);
  const queryTokens = extractQueryTokens(parsed);
  const language = (document.documentElement.lang || "en").split("-")[0].toLowerCase();
  const userIntentHints = deriveIntentHints(urlClass, queryTokens.length > 0);

  return {
    urlClass,
    domain,
    titleTokens,
    queryTokens,
    language,
    userIntentHints,
  };
}

// ---------------------------------------------------------------------------
// Sanitization for provider payloads
// ---------------------------------------------------------------------------

/**
 * Produce a plain object safe for JSON serialization to a content provider.
 * Enforces length limits and strips any field that exceeds them.
 */
export function sanitizeForProvider(
  ctx: PageContext,
): Record<string, unknown> {
  return {
    urlClass: ctx.urlClass,
    domain: ctx.domain.slice(0, MAX_DOMAIN_LENGTH),
    titleTokens: ctx.titleTokens.slice(0, MAX_TITLE_TOKENS).map((t) =>
      t.slice(0, MAX_TOKEN_LENGTH),
    ),
    queryTokens: ctx.queryTokens.slice(0, MAX_QUERY_TOKENS).map((t) =>
      t.slice(0, MAX_TOKEN_LENGTH),
    ),
    language: ctx.language.slice(0, 10),
    userIntentHints: ctx.userIntentHints,
  };
}
