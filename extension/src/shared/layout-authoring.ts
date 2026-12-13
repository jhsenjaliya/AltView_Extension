declare const __ALTVIEW_TEST_BUILD__: boolean;

export const REDDIT_HOST_PERMISSION = "https://www.reddit.com/*";
export const REDDIT_SCRIPT_ID = "altview-reddit-editor";
export const MAX_LAYOUT_EDITS = 60;
export const MAX_GEOMETRY_DELTA = 480;

export interface LayoutAnchor {
  tag: string;
  signature: string;
}

export type Enhancement =
  | { kind: "headings" }
  | { kind: "emphasis" }
  | { kind: "note"; text: string };

export interface GeometryDelta {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MIN_TEXT_SIZE = -2;
export const MAX_TEXT_SIZE = 4;
export const PAGE_THEMES = ["dark", "sepia", "contrast"] as const;
export type PageTheme = (typeof PAGE_THEMES)[number];

/** Presets, not raw CSS: every value is one of a few known steps. */
export interface StylePreset {
  /** Steps of about 10% from the element's own size; 0 is omitted. */
  textSize?: number;
  width?: "narrow" | "wide" | "full";
  spacing?: "compact" | "roomy";
}

export type LayoutEdit =
  | { kind: "move"; source: LayoutAnchor; peer: LayoutAnchor; side: "before" | "after" }
  | { kind: "enhance"; target: LayoutAnchor | null; enhancement: Enhancement }
  | { kind: "geometry"; target: LayoutAnchor; delta: GeometryDelta }
  | { kind: "hide"; target: LayoutAnchor }
  | { kind: "collapse"; target: LayoutAnchor }
  | { kind: "style"; target: LayoutAnchor; preset: StylePreset }
  /** Page-wide, at most one per layout. */
  | { kind: "page"; reader?: true; theme?: PageTheme };

export interface SavedLayout {
  version: 1;
  name: string;
  edits: LayoutEdit[];
  structure?: string;
}

export interface EditorStatus {
  active: boolean;
  /** Increases each time the user asks for AI on the page, so the panel can focus its prompt. */
  askRequest: number;
  selection: string | null;
  revision: number;
  saved: string | null;
  original: boolean;
  preview: boolean;
  session: string;
  /** Layouts of this website that match this page's structure, so the panel can pick the same one. */
  similar?: string[];
}

export function authoringUrl(href: string): URL | null {
  try {
    const url = new URL(href);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password ||
        url.hostname === "chromewebstore.google.com" ||
        (url.hostname === "chrome.google.com" && url.pathname.startsWith("/webstore"))) return null;
    return url;
  } catch {
    return null;
  }
}

export async function pageLayoutKey(href: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(href));
  const digest = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return "altview_url_layout:" + digest;
}

export function legacyRedditLayoutKey(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (typeof __ALTVIEW_TEST_BUILD__ !== "undefined" && __ALTVIEW_TEST_BUILD__ &&
      url.origin === "http://127.0.0.1:4173" && url.pathname === "/tests/fixtures/reddit-community-feed.html") {
    return "altview_reddit_layout:fixture";
  }
  if (url.origin !== "https://www.reddit.com") return null;
  if (/^\/(?:best|hot|new|top|rising|controversial)?\/?$/i.test(url.pathname)) {
    return "altview_reddit_layout:feed:home";
  }
  if (/^\/popular(?:\/(?:hot|new|top|rising|controversial))?\/?$/i.test(url.pathname)) {
    return "altview_reddit_layout:feed:popular";
  }
  const community = /^\/r\/([a-z0-9_]{2,32})(?:\/(?:hot|new|top|rising|controversial))?\/?$/i.exec(url.pathname);
  return community ? "altview_reddit_layout:" + community[1].toLowerCase() : null;
}

function anchor(value: unknown): value is LayoutAnchor {
  if (!value || typeof value !== "object") return false;
  const { tag, signature } = value as Partial<LayoutAnchor>;
  return typeof tag === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(tag) &&
    typeof signature === "string" && /^([0-9a-f]{8})\.([0-9a-f]{8})$/.test(signature);
}

export function readEnhancement(value: unknown): Enhancement | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as Record<string, unknown>;
  const keys = Object.keys(entry);
  if (keys.length === 1 && (entry.kind === "headings" || entry.kind === "emphasis")) {
    return { kind: entry.kind };
  }
  if (keys.length === 2 && entry.kind === "note" && typeof entry.text === "string" &&
      entry.text.trim() && entry.text.length <= 320) {
    return { kind: "note", text: entry.text.trim() };
  }
  return null;
}

export function readGeometryDelta(value: unknown): GeometryDelta | null {
  if (!value || typeof value !== "object") return null;
  const { x, y, width, height } = value as GeometryDelta;
  const numbers = [x, y, width, height];
  if (!numbers.every((amount) => Number.isInteger(amount) && Math.abs(amount) <= MAX_GEOMETRY_DELTA) ||
      !numbers.some((amount) => amount !== 0)) return null;
  return { x, y, width, height };
}

const PRESET_KEYS = new Set(["textSize", "width", "spacing"]);

/** Strictly reads a style preset: known keys and values only, at least one set. */
export function readStylePreset(value: unknown): StylePreset | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  if (Object.keys(entry).some((key) => !PRESET_KEYS.has(key))) return null;
  const preset: StylePreset = {};
  if (entry.textSize !== undefined) {
    if (!Number.isInteger(entry.textSize) || (entry.textSize as number) < MIN_TEXT_SIZE ||
        (entry.textSize as number) > MAX_TEXT_SIZE || entry.textSize === 0) return null;
    preset.textSize = entry.textSize as number;
  }
  if (entry.width !== undefined) {
    if (entry.width !== "narrow" && entry.width !== "wide" && entry.width !== "full") return null;
    preset.width = entry.width;
  }
  if (entry.spacing !== undefined) {
    if (entry.spacing !== "compact" && entry.spacing !== "roomy") return null;
    preset.spacing = entry.spacing;
  }
  return Object.keys(preset).length ? preset : null;
}

export function readLayout(value: unknown): SavedLayout | null {
  if (!value || typeof value !== "object") return null;
  const { version, name, edits } = value as Partial<SavedLayout>;
  if (version !== 1 || typeof name !== "string" || !name.trim() || name.length > 60 ||
      !Array.isArray(edits) || edits.length > MAX_LAYOUT_EDITS) return null;
  const clean: LayoutEdit[] = [];
  let hasPageEdit = false;
  for (const edit of edits) {
    if (edit?.kind === "hide" || edit?.kind === "collapse") {
      if (!anchor(edit.target) || Object.keys(edit).length !== 2) return null;
      clean.push({ kind: edit.kind, target: { tag: edit.target.tag, signature: edit.target.signature } });
      continue;
    }
    if (edit?.kind === "style") {
      const preset = anchor(edit.target) && Object.keys(edit).length === 3 ? readStylePreset(edit.preset) : null;
      if (!preset) return null;
      clean.push({ kind: "style", target: { tag: edit.target.tag, signature: edit.target.signature }, preset });
      continue;
    }
    if (edit?.kind === "page") {
      const page = edit as Record<string, unknown>;
      if (hasPageEdit || Object.keys(page).some((key) => key !== "kind" && key !== "reader" && key !== "theme") ||
          (page.reader !== undefined && page.reader !== true) ||
          (page.theme !== undefined && !PAGE_THEMES.includes(page.theme as PageTheme)) ||
          (page.reader === undefined && page.theme === undefined)) return null;
      hasPageEdit = true;
      const pageEdit: Extract<LayoutEdit, { kind: "page" }> = { kind: "page" };
      if (page.reader) pageEdit.reader = true;
      if (page.theme) pageEdit.theme = page.theme as PageTheme;
      clean.push(pageEdit);
      continue;
    }
    if (edit?.kind === "move" && anchor(edit.source) && anchor(edit.peer) &&
        (edit.side === "before" || edit.side === "after")) {
      clean.push({
        kind: "move",
        source: { tag: edit.source.tag, signature: edit.source.signature },
        peer: { tag: edit.peer.tag, signature: edit.peer.signature },
        side: edit.side,
      });
      continue;
    }
    if (edit?.kind === "geometry" && anchor(edit.target)) {
      const delta = readGeometryDelta(edit.delta);
      if (!delta) return null;
      clean.push({
        kind: "geometry",
        target: { tag: edit.target.tag, signature: edit.target.signature },
        delta,
      });
      continue;
    }
    if (edit?.kind !== "enhance" || (edit.target !== null && !anchor(edit.target))) return null;
    const enhancement = readEnhancement(edit.enhancement);
    if (!enhancement) return null;
    clean.push({
      kind: "enhance",
      target: edit.target && { tag: edit.target.tag, signature: edit.target.signature },
      enhancement,
    });
  }
  const { structure } = value as Partial<SavedLayout>;
  const layout: SavedLayout = { version: 1, name: name.trim(), edits: clean };
  if (typeof structure === "string" && /^[a-f0-9]{8}$/.test(structure)) layout.structure = structure;
  return layout;
}
