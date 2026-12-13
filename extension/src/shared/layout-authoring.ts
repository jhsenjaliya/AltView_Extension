declare const __ALTVIEW_TEST_BUILD__: boolean;

export const REDDIT_HOST_PERMISSION = "https://www.reddit.com/*";
export const REDDIT_SCRIPT_ID = "altview-reddit-editor";
export const MAX_LAYOUT_EDITS = 30;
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

export type LayoutEdit =
  | { kind: "move"; source: LayoutAnchor; peer: LayoutAnchor; side: "before" | "after" }
  | { kind: "enhance"; target: LayoutAnchor | null; enhancement: Enhancement }
  | { kind: "geometry"; target: LayoutAnchor; delta: GeometryDelta };

export interface SavedLayout {
  version: 1;
  name: string;
  edits: LayoutEdit[];
  structure?: string;
}

export interface EditorStatus {
  active: boolean;
  mode: "rearrange" | "enhance";
  selection: string | null;
  revision: number;
  saved: string | null;
  original: boolean;
  preview: boolean;
  session: string;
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

export function readLayout(value: unknown): SavedLayout | null {
  if (!value || typeof value !== "object") return null;
  const { version, name, edits } = value as Partial<SavedLayout>;
  if (version !== 1 || typeof name !== "string" || !name.trim() || name.length > 60 ||
      !Array.isArray(edits) || edits.length > MAX_LAYOUT_EDITS) return null;
  const clean: LayoutEdit[] = [];
  for (const edit of edits) {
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
