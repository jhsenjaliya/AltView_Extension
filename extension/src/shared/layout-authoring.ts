import { readBaseline, readFingerprint, type ElementFingerprint, type PageBaseline } from "./fingerprint";
import { readEarlySelectors } from "./early-css";

declare const __ALTVIEW_TEST_BUILD__: boolean;

export const REDDIT_HOST_PERMISSION = "https://www.reddit.com/*";
export const REDDIT_SCRIPT_ID = "altview-reddit-editor";
export const MAX_LAYOUT_EDITS = 60;
export const MAX_GEOMETRY_DELTA = 480;
export const MAX_FILTER_WORDS = 20;
export const MAX_FILTER_WORD_LENGTH = 40;
export const MAX_REPLACED_TEXT = 320;
export const MAX_RELOCATE_INDEX = 199;
export const MAX_AI_EDITS = 5;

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
  | { kind: "page"; reader?: true; theme?: PageTheme }
  /** Moves a block into another container; `index` counts the container's own children. */
  | { kind: "relocate"; source: LayoutAnchor; container: LayoutAnchor; index: number }
  /** A sticky rail at one side; collapses back into the page on narrow screens. */
  | { kind: "pin"; target: LayoutAnchor; side: "left" | "right" }
  | { kind: "grid"; target: LayoutAnchor; columns: GridColumns }
  /** Hides or dims the container's items whose text contains a word. */
  | { kind: "filter"; target: LayoutAnchor; keywords: string[]; mode: "hide" | "dim" }
  /** Replaces the plain text of one element. Personal: never contributed. */
  | { kind: "text"; target: LayoutAnchor; text: string };

export type GridColumns = 2 | 3 | "auto";
export type FilterMode = "hide" | "dim";

export interface SavedLayout {
  version: 1;
  name: string;
  edits: LayoutEdit[];
  structure?: string;
  /** What each anchored element looked like when saved, keyed by anchor signature. */
  fingerprints?: Record<string, ElementFingerprint>;
  baseline?: PageBaseline;
  /** Safe structural CSS selectors for pre-paint application, keyed by anchor signature. */
  earlySelectors?: Record<string, string>;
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

export function anchor(value: unknown): value is LayoutAnchor {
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

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/** Plain text only: one line, no control characters, at most 320 characters. */
export function readReplacementText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text && text.length <= MAX_REPLACED_TEXT && !CONTROL_CHARACTERS.test(text) ? text : null;
}

/** A short, de-duplicated word list: 1 to 20 words of at most 40 characters each. */
export function readKeywords(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.length || value.length > MAX_FILTER_WORDS) return null;
  const words: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return null;
    const word = entry.trim();
    if (!word || word.length > MAX_FILTER_WORD_LENGTH || CONTROL_CHARACTERS.test(word)) return null;
    if (!words.some((other) => other.toLowerCase() === word.toLowerCase())) words.push(word);
  }
  return words;
}

export function readGridColumns(value: unknown): GridColumns | null {
  return value === 2 || value === 3 || value === "auto" ? value : null;
}

/** Every anchor an edit depends on, so structure checks and previews can resolve them. */
export function editAnchors(edit: LayoutEdit): LayoutAnchor[] {
  if (edit.kind === "move") return [edit.source, edit.peer];
  if (edit.kind === "relocate") return [edit.source, edit.container];
  if (edit.kind === "page") return [];
  return edit.target ? [edit.target] : [];
}

/** Edits that hold the user's own words; they stay on this device and are never contributed. */
export function isPersonalEdit(edit: LayoutEdit): boolean {
  return edit.kind === "text" || edit.kind === "filter" || (edit.kind === "enhance" && edit.enhancement.kind === "note");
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
    if (edit?.kind === "relocate") {
      if (!anchor(edit.source) || !anchor(edit.container) || Object.keys(edit).length !== 4 ||
          !Number.isInteger(edit.index) || edit.index < 0 || edit.index > MAX_RELOCATE_INDEX) return null;
      clean.push({
        kind: "relocate",
        source: { tag: edit.source.tag, signature: edit.source.signature },
        container: { tag: edit.container.tag, signature: edit.container.signature },
        index: edit.index,
      });
      continue;
    }
    if (edit?.kind === "pin") {
      if (!anchor(edit.target) || Object.keys(edit).length !== 3 || (edit.side !== "left" && edit.side !== "right")) return null;
      clean.push({ kind: "pin", target: { tag: edit.target.tag, signature: edit.target.signature }, side: edit.side });
      continue;
    }
    if (edit?.kind === "grid") {
      const columns = readGridColumns(edit.columns);
      if (!anchor(edit.target) || Object.keys(edit).length !== 3 || columns === null) return null;
      clean.push({ kind: "grid", target: { tag: edit.target.tag, signature: edit.target.signature }, columns });
      continue;
    }
    if (edit?.kind === "filter") {
      const keywords = readKeywords(edit.keywords);
      if (!anchor(edit.target) || Object.keys(edit).length !== 4 || !keywords || (edit.mode !== "hide" && edit.mode !== "dim")) return null;
      clean.push({ kind: "filter", target: { tag: edit.target.tag, signature: edit.target.signature }, keywords, mode: edit.mode });
      continue;
    }
    if (edit?.kind === "text") {
      const text = readReplacementText(edit.text);
      if (!anchor(edit.target) || Object.keys(edit).length !== 3 || !text) return null;
      clean.push({ kind: "text", target: { tag: edit.target.tag, signature: edit.target.signature }, text });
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
  const fingerprints = readFingerprints((value as Partial<SavedLayout>).fingerprints, clean);
  if (fingerprints) layout.fingerprints = fingerprints;
  const baseline = readBaseline((value as Partial<SavedLayout>).baseline);
  if (baseline) layout.baseline = baseline;
  const earlySelectors = readEarlySelectors((value as Partial<SavedLayout>).earlySelectors, clean);
  if (earlySelectors) layout.earlySelectors = earlySelectors;
  return layout;
}

/** Fingerprints for the layout's own anchors only; a malformed one is dropped, not fatal. */
function readFingerprints(value: unknown, edits: LayoutEdit[]): Record<string, ElementFingerprint> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const signatures = new Set(edits.flatMap(editAnchors).map((item) => item.signature));
  const kept: Record<string, ElementFingerprint> = {};
  for (const [signature, entry] of Object.entries(value)) {
    const fingerprint = signatures.has(signature) ? readFingerprint(entry) : null;
    if (fingerprint) kept[signature] = fingerprint;
  }
  return Object.keys(kept).length ? kept : null;
}
