/**
 * What kind of page a layout was made on, so "Pages like this" can mean "other pages of the same
 * kind on this site" (every post, every feed, every article) rather than "pages whose markup hashes
 * the same". Decided from the address first and the page's markup second; no page text leaves it.
 */
export const PAGE_KINDS = ["feed", "post", "article", "search", "profile", "other"] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

export interface PageMatch {
  kind: PageKind;
  /** The address path with its variable parts (ids, slugs, names) replaced by `*`. */
  template: string;
}

const MAX_TEMPLATE = 200;

export function readPageMatch(value: unknown): PageMatch | null {
  if (!value || typeof value !== "object") return null;
  const { kind, template } = value as Partial<PageMatch>;
  if (!PAGE_KINDS.includes(kind as PageKind) || typeof template !== "string" || template.length > MAX_TEMPLATE ||
      !/^\/[a-z0-9_.~*\-/]*$/i.test(template)) return null;
  return { kind: kind as PageKind, template };
}

/** Plural, for labels: "Other post pages on reddit.com". */
export function pageKindLabel(kind: PageKind): string {
  return kind === "feed" ? "feed pages" : kind === "post" ? "post pages" : kind === "article" ? "article pages" :
    kind === "search" ? "search results" : kind === "profile" ? "profile pages" : "pages like this";
}

/** Path segments after these name a person, group or channel, not a kind of page. */
const NAMED_AFTER = new Set(["r", "u", "user", "users", "c", "channel", "profile", "people", "in", "tag", "tags", "topic",
  "topics", "category", "categories", "author", "authors", "wiki", "questions", "comments", "status", "p", "post", "posts",
  "article", "articles", "issues", "pull", "watch", "video", "videos", "item", "product", "dp"]);

function variable(segment: string, previous: string | undefined): boolean {
  return /\d/.test(segment) || segment.length > 24 || segment.startsWith("@") || (segment.match(/[-_]/g)?.length ?? 0) >= 2 ||
    /^[0-9a-f]{8,}$/i.test(segment) || (previous !== undefined && NAMED_AFTER.has(previous.toLowerCase()));
}

export function pathTemplate(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  const template = segments.map((segment, index) => variable(segment, segments[index - 1]) ? "*" : segment.toLowerCase());
  return ("/" + template.join("/")).replace(/[^a-z0-9_.~*\-/]/gi, "*").slice(0, MAX_TEMPLATE);
}

const SEARCH_PATH = /\/(?:search|results|find)(?:\/|$)/i;
const SEARCH_PARAMS = ["q", "query", "search_query", "search", "k", "keywords", "term"];

/** A kind from the address alone, when the address says it plainly. */
export function kindFromUrl(url: URL): PageKind | null {
  const path = url.pathname;
  if (SEARCH_PATH.test(path) || SEARCH_PARAMS.some((key) => url.searchParams.get(key))) return "search";
  if (/(?:^|\.)reddit\.com$/.test(url.hostname)) {
    if (/\/comments\//i.test(path)) return "post";
    if (/^\/(?:u|user)\//i.test(path)) return "profile";
    return "feed";
  }
  if (/^\/(?:u|user|users|profile|people|in)\/[^/]+\/?$/i.test(path) || /^\/@[^/]+\/?$/.test(path)) return "profile";
  if (/\/(?:comments|status|questions|issues|pull)\/[^/]+/i.test(path)) return "post";
  return null;
}

/** Many sibling items of the same shape, each with a link: a feed or list of results. */
function looksLikeFeed(root: ParentNode): boolean {
  const candidates = root.querySelectorAll("main, [role=main], [role=feed], body");
  for (const container of Array.from(candidates).slice(0, 4)) {
    if (container.matches("[role=feed]")) return true;
    const groups = new Map<string, number>();
    for (const item of container.querySelectorAll("article, li, [role=article], shreddit-post")) {
      if (!item.querySelector("a[href]")) continue;
      const key = (item.parentElement?.localName ?? "") + ">" + item.localName;
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    if ([...groups.values()].some((count) => count >= 6)) return true;
  }
  return false;
}

/** A kind from the page itself, for sites the address does not explain. */
export function kindFromDocument(doc: Document): PageKind {
  const type = doc.querySelector('meta[property="og:type"]')?.getAttribute("content")?.toLowerCase() ?? "";
  if (type === "profile") return "profile";
  if (type === "article" || doc.querySelector('[itemtype*="schema.org/Article" i], [itemtype*="schema.org/BlogPosting" i]')) return "article";
  if (looksLikeFeed(doc)) return "feed";
  const articles = doc.querySelectorAll("main article, [role=main] article, body > article");
  if (articles.length === 1 && doc.querySelector("h1")) return "article";
  return "other";
}

export function pageMatch(href: string, doc: Document | null): PageMatch | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  return { kind: kindFromUrl(url) ?? (doc ? kindFromDocument(doc) : "other"), template: pathTemplate(url.pathname) };
}

/**
 * Whether two pages of one site are the same kind. The same address shape always is; otherwise a
 * known kind must agree. "other" never matches by kind alone.
 */
export function samePageKind(saved: PageMatch, current: PageMatch): boolean {
  if (saved.template === current.template) return true;
  return saved.kind !== "other" && saved.kind === current.kind;
}
