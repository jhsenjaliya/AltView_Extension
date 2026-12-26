import { editAnchors, type LayoutEdit, type PageTheme } from "./layout-authoring";
import type { AppliesTo, LayoutEntry } from "./layout-store";
import { pageMatch, samePageKind, type PageMatch } from "./page-kind";
import type { PageView } from "./saved-layouts";

export const EARLY_STYLE_ID = "altview-early";
export const EARLY_CSS_PREFIX = "altview_early_css:";
export const EARLY_CSS_VERSION = 1;
export const MAX_EARLY_SELECTOR = 160;

/** Strict allowlist for deterministic structural selectors (no braces, semicolons, parens, commas, or comments). */
const SAFE_SELECTOR = /^[a-zA-Z0-9_#.\[\]="'>\s:-]+$/;
const FORBIDDEN_SELECTOR = /::|\s{2,}/;

export function earlyCssKey(domain: string): string {
  return EARLY_CSS_PREFIX + domain;
}

export function isSafeEarlySelector(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_EARLY_SELECTOR &&
    SAFE_SELECTOR.test(trimmed) && !FORBIDDEN_SELECTOR.test(trimmed) &&
    !/^[>+~]/.test(trimmed) && !/[>+~]$/.test(trimmed);
}

/** Keeps only valid selectors belonging to anchors present in `edits`. */
export function readEarlySelectors(value: unknown, edits: LayoutEdit[]): Record<string, string> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const signatures = new Set(edits.flatMap(editAnchors).map((anchor) => anchor.signature));
  const kept: Record<string, string> = {};
  for (const [signature, selector] of Object.entries(value)) {
    if (signatures.has(signature) && isSafeEarlySelector(selector)) {
      kept[signature] = selector.trim();
    }
  }
  return Object.keys(kept).length ? kept : null;
}

export interface EarlyCssEntry {
  id: string;
  css: string;
  url: string;
  appliesTo: AppliesTo;
  savedAt: number;
  pageKey?: string;
  legacyKey?: string;
  match?: PageMatch;
}

export interface EarlyCssCache {
  version: typeof EARLY_CSS_VERSION;
  entries: EarlyCssEntry[];
}

function readEarlyCssEntry(value: unknown): EarlyCssEntry | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<EarlyCssEntry>;
  if (typeof item.id !== "string" || typeof item.css !== "string" || !item.css.trim() ||
      typeof item.url !== "string" || (item.appliesTo !== "page" && item.appliesTo !== "similar" && item.appliesTo !== "site") ||
      typeof item.savedAt !== "number" || !Number.isFinite(item.savedAt)) return null;
  const entry: EarlyCssEntry = {
    id: item.id, css: item.css, url: item.url, appliesTo: item.appliesTo, savedAt: item.savedAt,
  };
  if (typeof item.pageKey === "string") entry.pageKey = item.pageKey;
  if (typeof item.legacyKey === "string") entry.legacyKey = item.legacyKey;
  if (item.match && typeof item.match.kind === "string" && typeof item.match.template === "string") {
    entry.match = { kind: item.match.kind, template: item.match.template };
  }
  return entry;
}

export function readEarlyCssCache(value: unknown): EarlyCssCache | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<EarlyCssCache>;
  if (item.version !== EARLY_CSS_VERSION || !Array.isArray(item.entries)) return null;
  const entries = item.entries.map(readEarlyCssEntry).filter((entry): entry is EarlyCssEntry => entry !== null);
  return { version: EARLY_CSS_VERSION, entries };
}

function redditScopes(entry: LayoutEntry): { element: string; html: string } {
  if (entry.domain !== "reddit.com" || entry.appliesTo !== "similar") {
    return { element: "", html: "html" };
  }
  const kind = (entry.match ?? pageMatch(entry.url, null))?.kind;
  if (kind === "post") {
    return {
      element: 'shreddit-app[pagetype="post_detail"] ',
      html: 'html:has(shreddit-app[pagetype="post_detail"])',
    };
  }
  if (kind === "feed") {
    const cond = 'shreddit-app:not([pagetype="post_detail"]):not([pagetype="search"]):not([pagetype="profile"])';
    return { element: `${cond} `, html: `html:has(${cond})` };
  }
  if (kind === "profile") {
    return {
      element: 'shreddit-app[pagetype="profile"] ',
      html: 'html:has(shreddit-app[pagetype="profile"])',
    };
  }
  if (kind === "search") {
    return {
      element: 'shreddit-app[pagetype="search"] ',
      html: 'html:has(shreddit-app[pagetype="search"])',
    };
  }
  return { element: "", html: "html" };
}

const THEME_FILTERS: Record<Exclude<PageTheme, "sepia">, string> = {
  dark: "invert(1) hue-rotate(180deg)",
  contrast: "contrast(1.4)",
};
const MEDIA_TAGS = ["img", "video", "canvas", "iframe", "embed", "object", "picture"];

/** True when an edit is completely satisfied by pre-paint CSS (no inline style write needed). */
export function isEditFullyCoveredByEarlyCss(
  edit: LayoutEdit,
  selectors: Record<string, string> | undefined,
  reboundSignatures?: ReadonlySet<string>,
): boolean {
  if (edit.kind === "hide") {
    return Boolean(selectors?.[edit.target.signature] && !reboundSignatures?.has(edit.target.signature));
  }
  if (edit.kind === "style") {
    return !edit.preset.textSize && Boolean(selectors?.[edit.target.signature] && !reboundSignatures?.has(edit.target.signature));
  }
  if (edit.kind === "page") {
    return !edit.reader && (edit.theme === "dark" || edit.theme === "contrast");
  }
  return false;
}

/** Deterministically compiles all CSS-safe edits of a layout into a pre-paint stylesheet. */
export function compileLayoutEarlyCss(
  entry: LayoutEntry,
  reboundSignatures?: ReadonlySet<string>,
): string | null {
  const selectors = entry.layout.earlySelectors;
  const scope = redditScopes(entry);
  const rules: string[] = [];

  for (const edit of entry.layout.edits) {
    if (edit.kind === "hide") {
      const sel = selectors?.[edit.target.signature];
      if (!sel || !isSafeEarlySelector(sel) || reboundSignatures?.has(edit.target.signature)) continue;
      rules.push(`${scope.element}${sel}{display:none !important;}`);
      continue;
    }
    if (edit.kind === "style") {
      const sel = selectors?.[edit.target.signature];
      if (!sel || !isSafeEarlySelector(sel) || reboundSignatures?.has(edit.target.signature)) continue;
      const decls: string[] = [];
      if (edit.preset.width === "narrow") {
        decls.push("max-width:42rem !important", "margin-left:auto !important", "margin-right:auto !important");
      } else if (edit.preset.width === "wide") {
        decls.push("max-width:none !important", "width:100% !important", "box-sizing:border-box !important");
      } else if (edit.preset.width === "full") {
        decls.push(
          "max-width:none !important", "width:100vw !important", "box-sizing:border-box !important",
          "margin-left:calc(50% - 50vw) !important", "margin-right:calc(50% - 50vw) !important",
        );
      }
      if (edit.preset.spacing) {
        const roomy = edit.preset.spacing === "roomy";
        decls.push(`line-height:${roomy ? "1.8" : "1.3"} !important`);
        rules.push(
          `${scope.element}${sel} :is(p,li,h1,h2,h3,h4,h5,h6,blockquote){` +
          `margin-top:${roomy ? "1em" : "0.3em"} !important;margin-bottom:${roomy ? "1em" : "0.3em"} !important;}`,
        );
      }
      if (decls.length) rules.push(`${scope.element}${sel}{${decls.join(";")};}`);
      continue;
    }
    if (edit.kind === "page" && (edit.theme === "dark" || edit.theme === "contrast")) {
      const filter = THEME_FILTERS[edit.theme];
      rules.push(`${scope.html}{filter:${filter} !important;}`);
      if (edit.theme === "dark") {
        const media = MEDIA_TAGS.map((tag) => `${scope.html} ${tag}`).join(",");
        rules.push(`${media}{filter:${filter} !important;}`);
      } else {
        rules.push(`${scope.html} a{text-decoration:underline !important;}`);
      }
    }
  }

  return rules.length ? rules.join("\n") : null;
}

export function buildEarlyCssCache(entries: LayoutEntry[]): EarlyCssCache {
  const cached: EarlyCssEntry[] = [];
  for (const entry of entries) {
    if (!entry.enabled) continue;
    const css = compileLayoutEarlyCss(entry);
    if (!css) continue;
    const item: EarlyCssEntry = {
      id: entry.id,
      css,
      url: entry.url,
      appliesTo: entry.appliesTo,
      savedAt: entry.savedAt,
    };
    if (entry.pageKey) item.pageKey = entry.pageKey;
    if (entry.legacyKey) item.legacyKey = entry.legacyKey;
    if (entry.match) item.match = entry.match;
    cached.push(item);
  }
  return { version: EARLY_CSS_VERSION, entries: cached };
}

const LEVEL: Record<AppliesTo, number> = { page: 3, similar: 2, site: 1 };

/** Picks the single winning early CSS entry for `href`, mirroring `chooseLayout()` priority. */
export function chooseEarlyCssEntry(
  cache: EarlyCssCache | null,
  href: string,
  pageKey: string | null,
  legacyKey: string | null,
  view: PageView | null,
  deleted = false,
): EarlyCssEntry | null {
  if (!cache || view?.paused || view?.choice === "built-in") return null;
  const here = pageMatch(href, null);
  let origin = "";
  try {
    origin = new URL(href).origin;
  } catch {
    return null;
  }
  const applicable = cache.entries.filter((entry) => {
    if (entry.appliesTo === "site") return true;
    if (entry.appliesTo === "page") return Boolean(pageKey && entry.pageKey === pageKey);
    if (pageKey && entry.pageKey === pageKey) return true;
    if (entry.legacyKey && deleted) return false;
    if (entry.legacyKey && legacyKey && entry.legacyKey === legacyKey) return true;
    let entryOrigin = "";
    try {
      entryOrigin = new URL(entry.url).origin;
    } catch {
      return false;
    }
    if (entryOrigin !== origin) return false;
    const saved = entry.match ?? pageMatch(entry.url, null);
    return Boolean(saved && here && samePageKind(saved, here));
  }).sort((a, b) => LEVEL[b.appliesTo] - LEVEL[a.appliesTo] || b.savedAt - a.savedAt || a.id.localeCompare(b.id));

  if (!applicable.length) return null;
  if (view?.layout) {
    const picked = applicable.find((entry) => entry.id === view.layout);
    if (picked) return picked;
  }
  return applicable[0];
}
