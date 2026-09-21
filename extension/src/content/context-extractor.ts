import type { PageContext } from "../shared/types";

const QUERY_PARAMETER_NAMES = ["q", "query", "search", "keyword", "term"] as const;
const SHOPPING_PATH_SEGMENTS: Record<string, true> = {
  shop: true,
  shopping: true,
  product: true,
  products: true,
  cart: true,
};
const DOCS_PATH_SEGMENTS: Record<string, true> = {
  docs: true,
  document: true,
  wiki: true,
};
const NEWS_PATH_SEGMENTS: Record<string, true> = {
  news: true,
  article: true,
};
const SOCIAL_DOMAINS = [
  "reddit.com",
  "x.com",
  "twitter.com",
  "facebook.com",
  "instagram.com",
  "linkedin.com",
  "mastodon.social",
] as const;
const MAX_TOKENS = 12;
const MAX_TOKEN_LENGTH = 64;

function tokenize(value: string): string[] {
  return value
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((token) => token.toLowerCase())
    .filter((token) => token.length <= MAX_TOKEN_LENGTH)
    .slice(0, MAX_TOKENS);
}

function recognizedQuery(search: string): string {
  const parameters = new URLSearchParams(search);

  for (const name of QUERY_PARAMETER_NAMES) {
    const value = parameters.get(name)?.trim();
    if (value) {
      return value;
    }
  }

  return "";
}


function classifyUrl(domain: string, pathname: string, hasRecognizedQuery: boolean): PageContext["urlClass"] {
  const labels = domain.split(".");
  const segments = pathname
    .toLowerCase()
    .split("/")
    .filter(Boolean);
  const hasSegment = (candidates: Record<string, true>): boolean =>
    segments.some((segment) => candidates[segment] === true);

  if (hasRecognizedQuery || segments.includes("search")) {
    return "search";
  }
  if (hasSegment(SHOPPING_PATH_SEGMENTS)) {
    return "shopping";
  }
  if (labels.some((label) => label === "docs" || label === "wiki") || hasSegment(DOCS_PATH_SEGMENTS)) {
    return "docs";
  }
  if (labels.includes("news") || hasSegment(NEWS_PATH_SEGMENTS)) {
    return "news";
  }
  if (
    SOCIAL_DOMAINS.some(
      (expected) => domain === expected || domain.endsWith(`.${expected}`),
    ) ||
    segments.includes("feed")
  ) {
    return "social";
  }
  return "other";
}

export function extractPageContext(location: Location, document: Document): PageContext {
  const domain = location.hostname.toLowerCase();
  const query = recognizedQuery(location.search);
  const fallbackLanguage = typeof navigator === "undefined" ? "und" : navigator.language;

  return {
    urlClass: classifyUrl(domain, location.pathname, query.length > 0),
    domain,
    titleTokens: tokenize(document.title),
    queryTokens: tokenize(query),
    language: document.documentElement.lang || fallbackLanguage || "und",
  };
}
