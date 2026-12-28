import {
  editAnchors, type Enhancement, type GridColumns, type LayoutAnchor, type LayoutEdit, type PageTheme, type StylePreset,
} from "../shared/layout-authoring";
import { isSafeEarlySelector } from "../shared/early-css";
import { SEPIA_AMOUNT, SEPIA_COUNTER_ID, sepiaCounterSvg } from "../shared/theme-filters";
import { TransactionLedger } from "./adapters/transaction-ledger";
import { applyGeometry, inspectGeometry } from "./layout-geometry";

export const EDITOR_HOST = "altview-layout-editor";
const OWNED = "[data-altview-created], #" + EDITOR_HOST;
const PROTECTED = "script, style, link, template, iframe, object, embed, nav, form, input, textarea, select, dialog, [contenteditable=true]";
export const HEADINGS = "h1, h2, h3, h4, [role=heading], shreddit-post [slot=title]";
const MAIN_REGION = "main, [role=main], shreddit-feed, #main-content";
const STABLE_REGION = "main, [role=main], shreddit-feed, #right-sidebar-container, aside";
const MAX_MATCHES = 1200;
const IDENTITY_TEXT_LIMIT = 180;

export interface AnchorCacheStats {
  lookups: number;
  hits: number;
  tagScans: number;
  skippedOverBudget: number;
}

interface AnchorCache {
  detailed: Map<string, { element: HTMLElement | null; count: number }>;
  byTag: Map<string, HTMLElement[] | null>;
  structure: WeakMap<HTMLElement, string | null>;
  id: WeakMap<HTMLElement, string>;
  legacyId: WeakMap<HTMLElement, string>;
  pageElement: WeakMap<HTMLElement, boolean>;
  stats: AnchorCacheStats;
}

let activeAnchorCache: AnchorCache | null = null;

function newAnchorCache(): AnchorCache {
  return {
    detailed: new Map(),
    byTag: new Map(),
    structure: new WeakMap(),
    id: new WeakMap(),
    legacyId: new WeakMap(),
    pageElement: new WeakMap(),
    stats: { lookups: 0, hits: 0, tagScans: 0, skippedOverBudget: 0 },
  };
}

/**
 * Runs `fn` with a shared anchor-resolution cache so repeated checks (structure, drift,
 * backfill, and edits) scan each tag and compute element identities once.
 */
export function withAnchorCache<T>(fn: () => T, statsOut?: AnchorCacheStats): T {
  if (activeAnchorCache) {
    const result = fn();
    if (statsOut) Object.assign(statsOut, activeAnchorCache.stats);
    return result;
  }
  const cache = newAnchorCache();
  activeAnchorCache = cache;
  try {
    return fn();
  } finally {
    if (statsOut) Object.assign(statsOut, cache.stats);
    activeAnchorCache = null;
  }
}

/**
 * Drops cached resolution results after a DOM edit. Visibility-only edits keep tag lists,
 * structure keys, and identities warm; structural or text edits drop everything.
 */
export function invalidateAnchorCache(structural: boolean): void {
  const cache = activeAnchorCache;
  if (!cache) return;
  cache.detailed.clear();
  cache.pageElement = new WeakMap();
  if (structural) {
    cache.byTag.clear();
    cache.structure = new WeakMap();
    cache.id = new WeakMap();
    cache.legacyId = new WeakMap();
  }
}

function isCachedPageElement(node: HTMLElement): boolean {
  const cache = activeAnchorCache;
  if (!cache) return isPageElement(node);
  const cached = cache.pageElement.get(node);
  if (cached !== undefined) return cached;
  const result = isPageElement(node);
  cache.pageElement.set(node, result);
  return result;
}

/** Reads at most `limit` characters of descendant text without flattening a whole subtree. */
function firstText(node: Element, limit: number): string {
  const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let text = "";
  for (let current = walker.nextNode(); current && text.length < limit; current = walker.nextNode()) {
    text += current.nodeValue ?? "";
  }
  return text.slice(0, limit);
}

export function isPageElement(node: unknown): node is HTMLElement {
  return node instanceof HTMLElement && node.isConnected && node !== document.body &&
    node !== document.documentElement && !node.closest(OWNED + ", " + PROTECTED) &&
    node.getClientRects().length > 0;
}

function hash(text: string): string {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) {
    value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  }
  return (value >>> 0).toString(16).padStart(8, "0");
}

const GENERATED_ID = /^(?:ember\d+|radix|:r)/i;

/** The element's id when the site chose it, and null when it is empty or generated per load. */
export function stableId(node: Element): string | null {
  return node.id && !GENERATED_ID.test(node.id) ? node.id : null;
}

function identity(node: HTMLElement, legacy = false): string {
  const semanticId = stableId(node) ?? "";
  if (!legacy && semanticId) return semanticId;
  if (!legacy && node.matches(MAIN_REGION)) return node.localName + ":" + (node.getAttribute("role") ?? "");
  if (!legacy && node.querySelector(":scope > main, :scope > #main-content, :scope > #right-sidebar-container")) {
    return node.localName + ":shell";
  }
  const wrapsMain = !legacy && !node.matches("shreddit-post") && Boolean(node.querySelector(MAIN_REGION));
  const post = wrapsMain ? null : (node.matches("shreddit-post") ? node : node.querySelector("shreddit-post"));
  const postId = post?.getAttribute("post-id") || post?.id;
  if (postId && /^t3_[a-z0-9]+$/i.test(postId)) return postId;
  if (semanticId) return semanticId;
  if (!legacy && node.localName === "recent-posts" && node.closest("#right-sidebar-container")) return "recent-posts";
  if (node.matches(STABLE_REGION)) {
    const aria = !legacy ? (node.getAttribute("aria-label")?.trim() ?? "") : "";
    return node.localName + ":" + (node.getAttribute("role") ?? "") + (aria ? ":" + aria : "");
  }
  const heading = node.matches(HEADINGS) ? node : node.querySelector(HEADINGS);
  const raw = (heading ? firstText(heading, IDENTITY_TEXT_LIMIT) : "") ||
    node.getAttribute("aria-label") ||
    firstText(node, IDENTITY_TEXT_LIMIT);
  return raw.slice(0, IDENTITY_TEXT_LIMIT).replace(/\s+/g, " ").trim();
}

function cachedIdentity(node: HTMLElement, legacy = false): string {
  const cache = activeAnchorCache;
  if (!cache) return identity(node, legacy);
  const map = legacy ? cache.legacyId : cache.id;
  const existing = map.get(node);
  if (existing !== undefined) return existing;
  const value = identity(node, legacy);
  map.set(node, value);
  return value;
}

function structureKey(node: HTMLElement): string | null {
  if (!node.parentElement) return null;
  const region = node.parentElement.closest(STABLE_REGION);
  const structure = [node.parentElement.localName, node.getAttribute("role"), region?.localName, region?.id].join("/");
  return hash(structure);
}

function cachedStructureKey(node: HTMLElement): string | null {
  const cache = activeAnchorCache;
  if (!cache) return structureKey(node);
  if (cache.structure.has(node)) return cache.structure.get(node) ?? null;
  const value = structureKey(node);
  cache.structure.set(node, value);
  return value;
}

const REPEATED_SUBTREES = new Set(["shreddit-post", "shreddit-comment"]);

function shellCandidatesForTag(tag: string): HTMLElement[] | null {
  const root = document.body;
  if (!root) return null;
  const results: HTMLElement[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      const el = node as Element;
      if (REPEATED_SUBTREES.has(el.localName) || el.id === EDITOR_HOST || el.hasAttribute("data-altview-created") ||
          el.localName === "script" || el.localName === "style" || el.localName === "template") {
        return NodeFilter.FILTER_REJECT;
      }
      return el.localName === tag ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLElement) {
      results.push(node);
      if (results.length > MAX_MATCHES) return null;
    }
  }
  return results;
}

function candidatesForTag(tag: string): HTMLElement[] | null {
  const cache = activeAnchorCache;
  if (cache && cache.byTag.has(tag)) return cache.byTag.get(tag) ?? null;
  if (cache) cache.stats.tagScans += 1;
  const all = document.getElementsByTagName(tag);
  if (all.length <= MAX_MATCHES) {
    const list = Array.from(all).filter((node): node is HTMLElement => node instanceof HTMLElement);
    if (cache) cache.byTag.set(tag, list);
    return list;
  }
  const byId = document.querySelectorAll(tag + "[id]");
  if (byId.length > MAX_MATCHES) {
    if (cache) {
      cache.stats.skippedOverBudget += 1;
      cache.byTag.set(tag, null);
    }
    return null;
  }
  const seen = new Set<HTMLElement>();
  for (const node of Array.from(byId)) {
    if (node instanceof HTMLElement) seen.add(node);
  }
  // On large feeds/comment threads (e.g. Reddit), most `div`s live inside repeated post or
  // comment elements. Combine `[id]` matches with shell elements outside those subtrees so
  // non-id layout containers stay resolvable after hydration without scanning every post card.
  let list = Array.from(seen);
  if (!REPEATED_SUBTREES.has(tag)) {
    const shell = shellCandidatesForTag(tag);
    if (shell) {
      const combined = new Set(seen);
      let fits = true;
      for (const node of shell) {
        combined.add(node);
        if (combined.size > MAX_MATCHES) {
          fits = false;
          break;
        }
      }
      if (fits) list = Array.from(combined);
    }
  }
  if (cache) cache.byTag.set(tag, list);
  return list;
}

/**
 * Finds the one element an anchor points at, and says how many it found. `count` is 0 (none), 1, or 2,
 * where 2 means two or more: the scan stops at the second match. A page with more than MAX_MATCHES
 * candidates is not scanned and reports count 0 with a null element, the same as "not found".
 * `element` is set only when `count` is 1.
 */
export function resolveAnchorDetailed(anchor: LayoutAnchor): { element: HTMLElement | null; count: number } {
  const cache = activeAnchorCache;
  const cacheKey = cache ? anchor.tag + "\0" + anchor.signature : "";
  if (cache) {
    cache.stats.lookups += 1;
    const hit = cache.detailed.get(cacheKey);
    if (hit) {
      cache.stats.hits += 1;
      return hit;
    }
  }
  let result: HTMLElement | null = null;
  let outcome: { element: HTMLElement | null; count: number };
  const [identityKey, structure] = anchor.signature.split(".");
  const candidates = candidatesForTag(anchor.tag);
  if (!candidates) {
    outcome = { element: null, count: 0 };
  } else {
    let ambiguous = false;
    for (const node of candidates) {
      if (cachedStructureKey(node) !== structure ||
          (hash(cachedIdentity(node)) !== identityKey && hash(cachedIdentity(node, true)) !== identityKey) ||
          !isCachedPageElement(node)) continue;
      if (result) {
        ambiguous = true;
        break;
      }
      result = node;
    }
    outcome = ambiguous ? { element: null, count: 2 } : { element: result, count: result ? 1 : 0 };
  }
  if (cache) cache.detailed.set(cacheKey, outcome);
  return outcome;
}

export function resolveAnchor(anchor: LayoutAnchor): HTMLElement | null {
  return resolveAnchorDetailed(anchor).element;
}

const SAFE_IDENT = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const SAFE_ARIA_LABEL = /^[A-Za-z0-9 _-]{1,60}$/;

function uniqueEarlySelector(selector: string, target: HTMLElement): string | null {
  if (!isSafeEarlySelector(selector)) return null;
  try {
    const matches = target.ownerDocument.querySelectorAll(selector);
    return matches.length === 1 && matches[0] === target ? selector : null;
  } catch {
    return null;
  }
}

function selectorStep(node: Element): string {
  const sid = stableId(node);
  if (sid && SAFE_IDENT.test(sid)) return `${node.localName}#${sid}`;
  const aria = node.getAttribute("aria-label")?.trim();
  if (aria && SAFE_ARIA_LABEL.test(aria)) return `${node.localName}[aria-label="${aria}"]`;
  const classes = Array.from(node.classList)
    .filter((name) => name.length <= 40 && SAFE_IDENT.test(name) && !name.includes(":"))
    .slice(0, 2);
  return classes.length ? `${node.localName}.${classes.join(".")}` : node.localName;
}

/**
 * Generates a short, strict, uniquely-matching structural CSS selector for pre-paint injection,
 * or null when no safe unique selector can be constructed without positional pseudo-classes.
 */
export function earlySelectorFor(node: HTMLElement): string | null {
  if (!node.isConnected) return null;
  const sid = stableId(node);
  if (sid && SAFE_IDENT.test(sid)) {
    const byId = uniqueEarlySelector(`${node.localName}#${sid}`, node);
    if (byId) return byId;
  }
  if (node.localName === "shreddit-feed") {
    const feed = uniqueEarlySelector("shreddit-feed", node);
    if (feed) return feed;
  }
  const aria = node.getAttribute("aria-label")?.trim();
  if (aria && SAFE_ARIA_LABEL.test(aria)) {
    const byAria = uniqueEarlySelector(`${node.localName}[aria-label="${aria}"]`, node);
    if (byAria) return byAria;
  }
  const role = node.getAttribute("role");
  if (role && SAFE_IDENT.test(role)) {
    const byRole = uniqueEarlySelector(`${node.localName}[role="${role}"]`, node);
    if (byRole) return byRole;
  }
  const direct = uniqueEarlySelector(selectorStep(node), node);
  if (direct) return direct;

  const parts = [selectorStep(node)];
  let current = node.parentElement;
  for (let depth = 0; depth < 4 && current && current !== node.ownerDocument.body; depth++, current = current.parentElement) {
    const step = selectorStep(current);
    parts.unshift(step);
    const candidate = parts.join(" > ");
    const matched = uniqueEarlySelector(candidate, node);
    if (matched) return matched;
    const parentId = stableId(current);
    if (parentId && SAFE_IDENT.test(parentId)) break;
  }
  return null;
}

/** Captures safe structural CSS selectors for anchors referenced by CSS-expressible edits. */
export function captureEarlySelectors(edits: LayoutEdit[]): Record<string, string> | null {
  const selectors: Record<string, string> = {};
  for (const edit of edits) {
    if (edit.kind !== "hide" && edit.kind !== "style") continue;
    if (selectors[edit.target.signature]) continue;
    const node = resolveAnchor(edit.target);
    const selector = node ? earlySelectorFor(node) : null;
    if (selector) selectors[edit.target.signature] = selector;
  }
  return Object.keys(selectors).length ? selectors : null;
}

export function anchorFor(node: HTMLElement): LayoutAnchor | null {
  if (!isPageElement(node)) return null;
  const value = identity(node);
  const structure = structureKey(node);
  if (!value || !structure || !/^[a-z][a-z0-9-]{0,39}$/.test(node.localName)) return null;
  const anchor = { tag: node.localName, signature: hash(value) + "." + structure };
  return resolveAnchor(anchor) === node ? anchor : null;
}

const GEOMETRY_REGION = STABLE_REGION + ", [role=complementary]";

export function canAdjustGeometry(node: HTMLElement): boolean {
  return isPageElement(node) && node.getRootNode() === document &&
    !node.matches("a, button, summary, header, footer, h1, h2, h3, h4, td, th, tr") &&
    (node.matches(GEOMETRY_REGION) || !node.querySelector("form, iframe, object, embed, dialog, [contenteditable=true]"));
}

export function canMove(node: HTMLElement): boolean {
  if (!isPageElement(node) || node.matches("a, button, summary, header, footer, main, [role=main]") ||
      node.querySelector(PROTECTED) || !node.parentElement || node.parentElement === document.body) return false;
  const style = getComputedStyle(node);
  return !["fixed", "sticky", "absolute"].includes(style.position) &&
    style.display !== "contents" && style.visibility === "visible" &&
    node.getBoundingClientRect().height > 2;
}

export function movablePeers(node: HTMLElement): HTMLElement[] {
  const parent = node.parentElement;
  if (!parent || !canMove(node)) return [];
  const { display } = getComputedStyle(parent);
  // display:contents wrappers participate in the ancestor layout while preserving DOM siblings.
  if (!["block", "flow-root", "flex", "inline-flex", "grid", "inline-grid", "contents"].includes(display)) return [];
  const peers: HTMLElement[] = [];
  for (const direction of ["previousElementSibling", "nextElementSibling"] as const) {
    const side: HTMLElement[] = [];
    let candidate = node[direction];
    for (let visited = 0; candidate && visited < 64 && side.length < 16; visited++, candidate = candidate[direction]) {
      if (candidate instanceof HTMLElement && candidate.localName === node.localName &&
          candidate.slot === node.slot && canMove(candidate)) side.push(candidate);
    }
    peers.push(...(direction === "previousElementSibling" ? side.reverse() : side));
  }
  return peers;
}

// Capture the unedited shell, ignoring text and repeated feed items.
export function pageStructure(edits: LayoutEdit[]): string | undefined {
  const target = pageTarget();
  if (!target) return undefined;
  function describe(node: Element): string {
    const style = getComputedStyle(node);
    return [node.localName, node.getAttribute("role"), style.display, style.position,
      style.flexDirection, style.gridTemplateColumns.split(" ").length].join(":");
  }
  const parts = [];
  for (let node: HTMLElement | null = target; node; node = node.parentElement) {
    parts.push(describe(node));
    if (node === document.body) break;
  }
  for (const root of [target, target.parentElement]) {
    if (!root) continue;
    const children = Array.from(root.children).slice(0, 64)
      .filter(child => !child.matches(OWNED + ", script, style, link, template, meta") && getComputedStyle(child).display !== "none")
      .map(describe);
    parts.push([...new Set(children)].join(","));
  }
  // A shared main region can contain very different grids and sidebars.
  for (const edit of edits) {
    for (const anchor of editAnchors(edit)) {
      const element = resolveAnchor(anchor);
      if (!element) return undefined;
      for (let node: HTMLElement | null = element; node && node !== target; node = node.parentElement) {
        parts.push(describe(node));
      }
    }
  }
  return hash(parts.join("/"));
}

export function pageTarget(): HTMLElement | null {
  const feed = document.querySelector("shreddit-feed");
  if (isPageElement(feed)) return feed;
  for (const candidate of document.querySelectorAll("main, [role=main], #main-content")) {
    if (isPageElement(candidate)) return candidate;
  }
  const body = document.body;
  return body?.children.length && body.getClientRects().length ? body : null;
}

export function pageParent(node: HTMLElement): HTMLElement | null {
  let current: Element = node;
  while (true) {
    const root = current.getRootNode();
    const parent = current.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    if (!parent || parent === document.body || parent === document.documentElement) return null;
    if (isPageElement(parent)) return parent;
    current = parent;
  }
}

export function adjustableBlock(node: HTMLElement): HTMLElement | null {
  for (let candidate: HTMLElement | null = node; candidate; candidate = pageParent(candidate)) {
    const visible = canAdjustGeometry(candidate) && inspectGeometry(candidate)?.visible;
    if (visible && visible.width > 0 && visible.height > 0 && anchorFor(candidate)) return candidate;
  }
  return null;
}

export function elementDescription(node: HTMLElement | null): string | null {
  if (!node) return null;
  // Do not send article content or page labels to the model or configuration UI.
  return "<" + node.localName + ">";
}

function enhance(ledger: TransactionLedger, target: HTMLElement, enhancement: Enhancement): boolean {
  if (enhancement.kind === "emphasis") {
    const nodes = target.matches(HEADINGS) ? [target] : Array.from(target.querySelectorAll<HTMLElement>(HEADINGS)).slice(0, 16);
    const visible = nodes.filter(isPageElement);
    for (const heading of visible) {
      const size = Number.parseFloat(getComputedStyle(heading).fontSize);
      ledger.setStyle(heading, "font-weight", "700", "important");
      ledger.setStyle(heading, "font-size", Math.min(size * 1.22, 64).toFixed(2) + "px", "important");
      ledger.setStyle(heading, "line-height", "1.35", "important");
    }
    return visible.length > 0;
  }

  const host = document.createElement("div");
  host.dataset.altviewCreated = "";
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
    :host { display:block; margin:8px 0 12px; color-scheme:light dark; }
    .content { background:light-dark(#fff4ed,#302831); color:light-dark(#382922,#f7eee8);
      border:1px solid light-dark(#e4c8b9,#60515b); border-radius:9px; padding:9px 12px;
      font:14px/1.5 system-ui,sans-serif; overflow-wrap:anywhere; }
    strong { display:block; }
    ul { display:flex; flex-wrap:wrap; gap:4px 12px; list-style:none; padding:0; margin:4px 0 0; }
    button { text-align:left; font:inherit; color:inherit; background:transparent; border:0;
      text-decoration:underline; padding:0; }
    p { margin:4px 0 0; white-space:pre-wrap; }
  `;
  const card = document.createElement("div");
  card.className = "content";
  const title = document.createElement("strong");
  title.textContent = enhancement.kind === "note" ? "My note" : "On this page";
  card.append(title);
  if (enhancement.kind === "note") {
    const note = document.createElement("p");
    note.textContent = enhancement.text;
    card.append(note);
  } else {
    const headings = Array.from(target.querySelectorAll<HTMLElement>("h2, h3, [role=heading], shreddit-post [slot=title]"))
      .filter((node) => isPageElement(node) && node.textContent?.trim()).slice(0, 6);
    if (!headings.length) return false;
    const list = document.createElement("ul");
    for (const heading of headings) {
      const item = document.createElement("li");
      const link = document.createElement("button");
      link.type = "button";
      link.textContent = heading.textContent?.trim().slice(0, 100) ?? "";
      link.onclick = () => heading.scrollIntoView({ block: "center" });
      item.append(link);
      list.append(item);
    }
    card.append(list);
  }
  shadow.append(style, card);
  if (target === document.body || !target.parentElement ||
      target.parentElement === document.body && target.matches("main, [role=main]")) {
    target.prepend(host);
  } else if (target.matches("li, td, th, tr")) {
    // Keep the markup valid. Table row enhancement needs a dedicated renderer.
    return false;
  } else {
    target.before(host);
  }
  ledger.recordCreatedElement(host);
  return true;
}

/** The page's main region and anything holding it can never be hidden or collapsed. */
function canHide(node: HTMLElement): boolean {
  const main = pageTarget();
  return isPageElement(node) && !node.matches(MAIN_REGION) && !(main && node.contains(main));
}

function collapse(ledger: TransactionLedger, target: HTMLElement): boolean {
  if (!canHide(target) || target.matches("li, td, th, tr, dt, dd, option, caption, thead, tbody, tfoot") || !target.parentElement) return false;
  const label = (target.matches(HEADINGS) ? target : target.querySelector(HEADINGS))?.textContent
    ?.replace(/\s+/g, " ").trim().slice(0, 48) || "<" + target.localName + ">";
  const original = {
    value: target.style.getPropertyValue("display"), priority: target.style.getPropertyPriority("display"),
  };
  const host = document.createElement("div");
  host.dataset.altviewCreated = "";
  host.dataset.altviewToggle = "";
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
    :host { display:block; margin:4px 0; color-scheme:light dark; }
    button { font:13px/1.4 system-ui,sans-serif; color:light-dark(#382922,#f7eee8);
      background:light-dark(#fff4ed,#302831); border:1px solid light-dark(#e4c8b9,#60515b);
      border-radius:7px; padding:3px 9px; cursor:pointer; max-width:100%; overflow-wrap:anywhere; text-align:left; }
    button:hover { background:light-dark(#f6e8df,#51404c); }
  `;
  const toggle = document.createElement("button");
  toggle.type = "button";
  let expanded = false;
  const sync = () => {
    toggle.textContent = (expanded ? "Hide " : "Show ") + label;
    toggle.setAttribute("aria-expanded", String(expanded));
    if (expanded) {
      ledger.writeStyle(target, (declaration) => original.value
        ? declaration.setProperty("display", original.value, original.priority)
        : declaration.removeProperty("display"));
    } else {
      ledger.setStyle(target, "display", "none", "important");
    }
  };
  toggle.onclick = () => { expanded = !expanded; sync(); };
  shadow.append(style, toggle);
  target.before(host);
  ledger.recordCreatedElement(host);
  sync();
  return true;
}

function scaledText(ledger: TransactionLedger, target: HTMLElement, steps: number): boolean {
  const factor = Math.max(0.5, 1 + steps * 0.1);
  const nodes = [target, ...Array.from(target.querySelectorAll("*")).slice(0, 400)]
    .filter((node): node is HTMLElement => node instanceof HTMLElement && !node.closest(OWNED) &&
      !node.matches("script, style, template") && node.getClientRects().length > 0);
  // Read every size before writing any, so one write cannot change the next measurement.
  const sizes = nodes.map((node) => Number.parseFloat(getComputedStyle(node).fontSize));
  let changed = false;
  nodes.forEach((node, index) => {
    if (!(sizes[index] > 0)) return;
    ledger.setStyle(node, "font-size", (sizes[index] * factor).toFixed(2) + "px", "important");
    changed = true;
  });
  return changed;
}

function applyStyle(ledger: TransactionLedger, target: HTMLElement, preset: StylePreset): boolean {
  if (!isPageElement(target)) return false;
  let changed = false;
  if (preset.textSize) changed = scaledText(ledger, target, preset.textSize) || changed;
  if (preset.width === "narrow") {
    ledger.setStyle(target, "max-width", "42rem", "important");
    ledger.setStyle(target, "margin-left", "auto", "important");
    ledger.setStyle(target, "margin-right", "auto", "important");
    changed = true;
  } else if (preset.width === "wide") {
    ledger.setStyle(target, "max-width", "none", "important");
    ledger.setStyle(target, "width", "100%", "important");
    ledger.setStyle(target, "box-sizing", "border-box", "important");
    changed = true;
  } else if (preset.width === "full") {
    ledger.setStyle(target, "max-width", "none", "important");
    ledger.setStyle(target, "width", "100vw", "important");
    ledger.setStyle(target, "box-sizing", "border-box", "important");
    ledger.setStyle(target, "margin-left", "calc(50% - 50vw)", "important");
    ledger.setStyle(target, "margin-right", "calc(50% - 50vw)", "important");
    changed = true;
  }
  if (preset.spacing) {
    const roomy = preset.spacing === "roomy";
    ledger.setStyle(target, "line-height", roomy ? "1.8" : "1.3", "important");
    const blocks = Array.from(target.querySelectorAll<HTMLElement>("p, li, h1, h2, h3, h4, h5, h6, blockquote")).slice(0, 200)
      .filter((node) => !node.closest(OWNED) && node.getClientRects().length > 0);
    for (const block of blocks) {
      ledger.setStyle(block, "margin-top", roomy ? "1em" : "0.3em", "important");
      ledger.setStyle(block, "margin-bottom", roomy ? "1em" : "0.3em", "important");
    }
    changed = true;
  }
  return changed;
}

const THEME_FILTERS: Record<PageTheme, string> = {
  dark: "invert(1) hue-rotate(180deg)",
  sepia: "sepia(" + SEPIA_AMOUNT + ")",
  contrast: "contrast(1.4)",
};
const MEDIA = "html img, html video, html canvas, html iframe, html embed, html object";

function applyTheme(ledger: TransactionLedger, theme: PageTheme): boolean {
  const style = document.createElement("style");
  style.dataset.altviewCreated = "";
  const filter = THEME_FILTERS[theme];
  // Filters recolor the page, but photos and video keep their own colors: dark flips them back and
  // sepia undoes its tint with the inverse color matrix. The editor's toolbar sits in the top layer, outside the filter.
  style.textContent = `html { filter: ${filter} !important; }` +
    (theme === "dark" ? `\n${MEDIA}, html picture { filter: ${filter} !important; }` : "") +
    (theme === "sepia" ? `\n${MEDIA} { filter: url(#${SEPIA_COUNTER_ID}) !important; }` : "") +
    (theme === "contrast" ? " html a { text-decoration: underline !important; }" : "");
  if (theme === "sepia") {
    const holder = document.createElement("div");
    holder.innerHTML = sepiaCounterSvg();
    const svg = holder.firstElementChild as HTMLElement;
    svg.dataset.altviewCreated = "";
    document.documentElement.append(svg);
    ledger.recordCreatedElement(svg);
  }
  (document.head ?? document.documentElement).append(style);
  ledger.recordCreatedElement(style);
  return true;
}

/** Shows only the page's main region, centered at a readable width. */
function applyReader(ledger: TransactionLedger): boolean {
  const target = pageTarget();
  if (!target || target === document.body) return false;
  for (let node: HTMLElement = target; node !== document.body && node.parentElement; node = node.parentElement) {
    const parent = node.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === node || !(sibling instanceof HTMLElement) ||
          sibling.matches(OWNED + ", script, style, link, template, meta, noscript") ||
          getComputedStyle(sibling).display === "none") continue;
      ledger.setStyle(sibling, "display", "none", "important");
    }
    // A grid or flex row would keep the article in its old column.
    if (/(?:flex|grid)$/.test(getComputedStyle(parent).display)) ledger.setStyle(parent, "display", "block", "important");
  }
  ledger.setStyle(target, "max-width", "44rem", "important");
  ledger.setStyle(target, "width", "100%", "important");
  ledger.setStyle(target, "box-sizing", "border-box", "important");
  ledger.setStyle(target, "margin-left", "auto", "important");
  ledger.setStyle(target, "margin-right", "auto", "important");
  ledger.setStyle(target, "float", "none", "important");
  ledger.setStyle(target, "line-height", "1.6", "important");
  const rect = target.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function applyPage(ledger: TransactionLedger, edit: Extract<LayoutEdit, { kind: "page" }>): boolean {
  if (edit.reader && !applyReader(ledger)) return false;
  return !edit.theme || applyTheme(ledger, edit.theme);
}


const HIDDEN_PARTS = OWNED + ", script, style, link, template, meta, noscript";
const BLOCK_DISPLAYS = ["block", "flow-root", "flex", "grid"];

/** The element children that belong to the page, in order; the editor's own hosts are not counted. */
export function pageChildren(parent: Element): HTMLElement[] {
  return Array.from(parent.children).filter((child): child is HTMLElement =>
    child instanceof HTMLElement && !child.matches(HIDDEN_PARTS));
}

/** The repeated children of a list or feed: the most common tag, when at least two share it. */
export function listItems(container: HTMLElement): HTMLElement[] {
  const children = pageChildren(container).slice(0, 400);
  const counts = new Map<string, number>();
  for (const child of children) counts.set(child.localName, (counts.get(child.localName) ?? 0) + 1);
  let tag = "";
  for (const [name, count] of counts) if (count > (counts.get(tag) ?? 1)) tag = name;
  return tag ? children.filter((child) => child.localName === tag) : [];
}

/** A short name for a block, for lists the user reads: its first heading or text, else "<tag> block". */
export function describeBlock(node: HTMLElement): string {
  const heading = node.matches(HEADINGS) ? node : node.querySelector(HEADINGS);
  const text = (heading?.textContent || node.getAttribute("aria-label") || node.textContent || "")
    .replace(/\s+/g, " ").trim();
  return text ? (text.length > 44 ? text.slice(0, 44).trimEnd() + "…" : text) : node.localName + " block";
}

/** The part of the page that holds the main content and its neighbouring columns. */
function layoutRoot(): HTMLElement | null {
  const target = pageTarget();
  if (!target) return null;
  const main = target.closest<HTMLElement>("main, [role=main]") ?? target;
  const parent = main.parentElement;
  return parent && parent !== document.documentElement ? parent : document.body;
}

const NOT_RELOCATED = "a, button, summary, header, footer, nav, main, [role=main], tr, td, th, thead, tbody, tfoot, caption, dt, dd, option, legend, figcaption";

export function canRelocate(node: HTMLElement): boolean {
  const main = pageTarget();
  return canMove(node) && node.getRootNode() === document && !node.matches(NOT_RELOCATED + ", " + MAIN_REGION) &&
    !(main && node.contains(main)) && !node.closest("a, button");
}

/** Where a block may be dropped: a visible block container in the main layout, never inside a link, button or form. */
export function canContain(container: HTMLElement, source: HTMLElement): boolean {
  const root = layoutRoot();
  if (!root || !root.contains(container) || !isPageElement(container) || container.getRootNode() !== document) return false;
  if (container === source || source.contains(container) || container === source.parentElement) return false;
  if (container.closest("a, button, summary, header, footer, [role=button], [aria-hidden=true]")) return false;
  const list = container.matches("ul, ol, menu");
  if (list !== source.matches("li")) return false;
  if (!list && !container.matches("div, section, article, aside, main") && !container.localName.includes("-")) return false;
  // A column holds blocks like this one (or nothing yet) and no loose text; a card with its own text is not a column.
  const kids = pageChildren(container);
  const loose = Array.from(container.childNodes).some((child) => child.nodeType === Node.TEXT_NODE && !!child.textContent?.trim());
  if (loose || !(kids.some((kid) => kid.localName === source.localName) || (!kids.length && !container.textContent?.trim()))) return false;
  return BLOCK_DISPLAYS.includes(getComputedStyle(container).display);
}

export function relocationTargets(source: HTMLElement): HTMLElement[] {
  const root = layoutRoot();
  if (!root || !canRelocate(source)) return [];
  const found: HTMLElement[] = [];
  // Scan breadth-first so sibling columns (e.g. a right sidebar) are reached before a long feed exhausts the budget.
  const queue: HTMLElement[] = [root];
  for (let head = 0; head < queue.length && queue.length < 1500 && found.length < 40; head++) {
    const node = queue[head];
    if (canContain(node, source)) found.push(node);
    if (node === source || source.contains(node) || REPEATED_SUBTREES.has(node.localName)) continue;
    const tagCounts = new Map<string, number>();
    for (const child of pageChildren(node)) {
      const count = tagCounts.get(child.localName) ?? 0;
      if (count >= 24) continue;
      tagCounts.set(child.localName, count + 1);
      queue.push(child);
      if (queue.length >= 1500) break;
    }
  }
  return found;
}

/** Which child position a pointer at (x, y) means inside a container. */
export function insertionIndex(container: HTMLElement, x: number, y: number): number {
  const style = getComputedStyle(container);
  const horizontal = style.display === "flex" && style.flexDirection.startsWith("row");
  const children = pageChildren(container);
  for (let index = 0; index < children.length; index++) {
    const rect = children[index].getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) continue;
    if ((horizontal ? rect.left + rect.width / 2 : rect.top + rect.height / 2) > (horizontal ? x : y)) return Math.min(index, MAX_INDEX);
  }
  return Math.min(children.length, MAX_INDEX);
}
const MAX_INDEX = 199;

function relocate(ledger: TransactionLedger, edit: Extract<LayoutEdit, { kind: "relocate" }>): HTMLElement | null {
  const source = resolveAnchor(edit.source);
  const container = resolveAnchor(edit.container);
  if (!source || !container || !canRelocate(source) || !canContain(container, source)) return null;
  const children = pageChildren(container);
  const before = children[edit.index] ?? null;
  const overflow = document.documentElement.scrollWidth;
  // All or nothing: a move that does not fit is undone by the caller's ledger, never half kept.
  // Plain insertion: Chrome's state-preserving move can crash the page when a block moves between columns and back.
  if (!ledger.relocate(source, container, before, false) || source.parentElement !== container) return null;
  const rect = source.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && getComputedStyle(source).display !== "none" &&
    document.documentElement.scrollWidth <= Math.max(overflow, window.innerWidth) + 2 ? source : null;
}

function ownedStyle(ledger: TransactionLedger, css: string): void {
  const style = document.createElement("style");
  style.dataset.altviewCreated = "";
  style.textContent = css;
  (document.head ?? document.documentElement).append(style);
  ledger.recordCreatedElement(style);
}

export function canPin(node: HTMLElement): boolean {
  const main = pageTarget();
  if (!isPageElement(node) || node.getRootNode() !== document || node.matches(MAIN_REGION + ", a, button, summary, header, footer, li, td, th, tr") ||
      (main && node.contains(main)) || node.closest("a, button") || !node.parentElement) return false;
  const style = getComputedStyle(node);
  return ["static", "relative"].includes(style.position) && BLOCK_DISPLAYS.includes(style.display);
}

const PIN_WIDE = "(min-width: 900px)";

/** A side rail: sticky, beside the content (floated, or placed by flex/grid), and back in the page flow on narrow screens. */
function pin(ledger: TransactionLedger, target: HTMLElement, side: "left" | "right"): boolean {
  if (!canPin(target)) return false;
  ownedStyle(ledger, `@media ${PIN_WIDE} {
    [data-altview-pin] { position: sticky !important; top: 12px !important; align-self: flex-start !important;
      width: min(22rem, 30%) !important; max-height: calc(100vh - 24px); overflow: auto; box-sizing: border-box !important; }
    [data-altview-pin=left] { float: left !important; margin: 0 16px 12px 0 !important; order: -1 !important; }
    [data-altview-pin=right] { float: right !important; margin: 0 0 12px 16px !important; order: 999 !important; }
  }`);
  ledger.setAttribute(target, "data-altview-pin", side);
  if (!window.matchMedia(PIN_WIDE).matches) return true;
  const rect = target.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.left >= -2 && rect.right <= window.innerWidth + 2 &&
    getComputedStyle(target).position === "sticky";
}

export function canGrid(node: HTMLElement): boolean {
  return isPageElement(node) && node.getRootNode() === document && !node.matches("table, thead, tbody, tfoot, tr, select, dl, a, button") &&
    BLOCK_DISPLAYS.includes(getComputedStyle(node).display) && listItems(node).length >= 2;
}

function grid(ledger: TransactionLedger, target: HTMLElement, columns: GridColumns): boolean {
  if (!canGrid(target)) return false;
  const overflow = document.documentElement.scrollWidth;
  ownedStyle(ledger, `[data-altview-grid] { display: grid !important; gap: 12px !important; align-items: start !important; }
    [data-altview-grid="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
    [data-altview-grid="3"] { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
    [data-altview-grid="auto"] { grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)) !important; }
    @media (max-width: 560px) { [data-altview-grid] { grid-template-columns: minmax(0, 1fr) !important; } }`);
  ledger.setAttribute(target, "data-altview-grid", String(columns));
  if (getComputedStyle(target).display !== "grid") return false;
  const [first, second] = listItems(target).map((item) => item.getBoundingClientRect());
  const sideBySide = window.matchMedia("(max-width: 560px)").matches || second.left > first.left + 2;
  return first.width > 0 && sideBySide && document.documentElement.scrollWidth <= Math.max(overflow, window.innerWidth) + 2;
}

/** Hides or dims list items that mention a word, and keeps doing so as the site adds more items. */
function filter(ledger: TransactionLedger, target: HTMLElement, keywords: string[], mode: "hide" | "dim"): boolean {
  if (!isPageElement(target) || target.getRootNode() !== document || listItems(target).length < 2) return false;
  const words = keywords.map((word) => word.toLowerCase());
  const property = mode === "hide" ? "display" : "opacity";
  const value = mode === "hide" ? "none" : "0.3";
  const originals = new Map<HTMLElement, { value: string; priority: string }>();
  let timer = 0;
  let stopped = false;
  const run = () => {
    timer = 0;
    if (stopped || !target.isConnected) return;
    for (const item of listItems(target)) {
      const text = (item.textContent ?? "").slice(0, 6000).toLowerCase();
      const match = words.some((word) => text.includes(word));
      const marked = originals.get(item);
      if (match && !marked) {
        originals.set(item, { value: item.style.getPropertyValue(property), priority: item.style.getPropertyPriority(property) });
        ledger.setStyle(item, property, value, "important");
      } else if (!match && marked) {
        originals.delete(item);
        ledger.writeStyle(item, (declaration) => marked.value
          ? declaration.setProperty(property, marked.value, marked.priority) : declaration.removeProperty(property));
      }
    }
  };
  // Feeds append items later: a throttled observer applies the same words to what arrives.
  const observer = new MutationObserver(() => {
    if (!timer && !stopped) timer = window.setTimeout(run, 250);
  });
  observer.observe(target, { childList: true, subtree: true, characterData: true });
  ledger.onRestore(() => {
    stopped = true;
    observer.disconnect();
    window.clearTimeout(timer);
  });
  run();
  return true;
}

/** An element whose content is one plain text run: no child elements. */
export function isPlainText(node: HTMLElement): boolean {
  return isPageElement(node) && node.getRootNode() === document && !node.matches("button, option, textarea, input, select, svg, math") &&
    node.childElementCount === 0 && node.childNodes.length > 0 &&
    Array.from(node.childNodes).every((child) => child.nodeType === Node.TEXT_NODE || child.nodeType === Node.COMMENT_NODE) &&
    !!node.textContent?.trim();
}

/** The text an element shows, for lists and forms. */
export function plainTextOf(node: HTMLElement): string {
  return (node.textContent ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Replaces an element's text and keeps it replaced when the site re-renders: the text is set
 * again if the site changes it, and applied to the new element if the site swaps the element out.
 */
function replaceText(ledger: TransactionLedger, anchor: LayoutAnchor, target: HTMLElement, text: string): boolean {
  if (!isPlainText(target)) return false;
  let current = target;
  let mine: Text | null = null;
  let originals: Node[] = [];
  let timer = 0;
  let stopped = false;
  const adopt = (node: HTMLElement) => {
    current = node;
    originals = Array.from(node.childNodes);
    mine = document.createTextNode(text);
    node.replaceChildren(mine);
  };
  const check = () => {
    timer = 0;
    if (stopped) return;
    if (!current.isConnected) {
      const next = resolveAnchor(anchor);
      if (next && isPlainText(next)) adopt(next);
    } else if (current.childNodes.length !== 1 || current.firstChild !== mine || mine?.data !== text) {
      // A re-render that brings in other elements is the site's own content; leave it alone.
      if (isPlainText(current)) adopt(current);
    }
  };
  const observer = new MutationObserver(() => {
    if (!timer && !stopped) timer = window.setTimeout(check, 120);
  });
  adopt(target);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  ledger.onRestore(() => {
    stopped = true;
    observer.disconnect();
    window.clearTimeout(timer);
    // Put the site's own text back, unless the site has since written something else there.
    if (current.isConnected && current.childNodes.length === 1 && current.firstChild === mine) current.replaceChildren(...originals);
  });
  return true;
}

export function applyEdit(ledger: TransactionLedger, edit: LayoutEdit): HTMLElement | null {
  if (edit.kind === "page") return applyPage(ledger, edit) ? document.body : null;
  if (edit.kind === "hide" || edit.kind === "collapse" || edit.kind === "style") {
    const target = resolveAnchor(edit.target);
    if (!target) return null;
    if (edit.kind === "style") return applyStyle(ledger, target, edit.preset) ? target : null;
    if (edit.kind === "collapse") return collapse(ledger, target) ? target : null;
    if (!canHide(target)) return null;
    ledger.setStyle(target, "display", "none", "important");
    return target;
  }
  if (edit.kind === "relocate") return relocate(ledger, edit);
  if (edit.kind === "pin" || edit.kind === "grid" || edit.kind === "filter" || edit.kind === "text") {
    const target = resolveAnchor(edit.target);
    if (!target) return null;
    const applied = edit.kind === "pin" ? pin(ledger, target, edit.side) : edit.kind === "grid" ? grid(ledger, target, edit.columns) :
      edit.kind === "filter" ? filter(ledger, target, edit.keywords, edit.mode) : replaceText(ledger, edit.target, target, edit.text);
    return applied ? target : null;
  }
  if (edit.kind === "geometry") {
    const target = resolveAnchor(edit.target);
    return target && canAdjustGeometry(target) && applyGeometry(ledger, target, edit.delta) ? target : null;
  }
  if (edit.kind === "enhance") {
    const target = edit.target ? resolveAnchor(edit.target) : pageTarget();
    return target && (target === document.body || isPageElement(target)) && enhance(ledger, target, edit.enhancement) ? target : null;
  }
  const source = resolveAnchor(edit.source);
  const peer = resolveAnchor(edit.peer);
  if (!source || !peer || !source.parentElement || !movablePeers(source).includes(peer)) return null;
  const base = source.getBoundingClientRect();
  const reference = peer.getBoundingClientRect();
  const parent = source.parentElement;
  const next = edit.side === "before" ? peer : peer.nextSibling;
  if (next === source) return source;
  // Guard use outside of a valid layout context before retaining a move.
  if (!ledger.relocate(source, parent, next) || source.parentElement !== parent) return null;
  const rect = source.getBoundingClientRect();
  const peerRect = peer.getBoundingClientRect();
  const relation = source.compareDocumentPosition(peer);
  const correctlyOrdered = edit.side === "before" ? relation & Node.DOCUMENT_POSITION_FOLLOWING :
    relation & Node.DOCUMENT_POSITION_PRECEDING;
  const overlaps = (a: DOMRect, b: DOMRect): boolean =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
  return Boolean(correctlyOrdered) && rect.width > 0 && rect.height > 0 &&
    rect.left >= Math.min(-2, base.left - 2) && rect.right <= Math.max(window.innerWidth, base.right) + 2 &&
    (overlaps(base, reference) || !overlaps(rect, peerRect)) ? source : null;
}
