import type { Enhancement, LayoutAnchor, LayoutEdit } from "../shared/layout-authoring";
import { TransactionLedger } from "./adapters/transaction-ledger";
import { applyGeometry, inspectGeometry } from "./layout-geometry";

export const EDITOR_HOST = "altview-layout-editor";
const OWNED = "[data-altview-created], #" + EDITOR_HOST;
const PROTECTED = "script, style, link, template, iframe, object, embed, nav, form, input, textarea, select, dialog, [contenteditable=true]";
const HEADINGS = "h1, h2, h3, h4, [role=heading], shreddit-post [slot=title]";
const MAIN_REGION = "main, [role=main], shreddit-feed, #main-content";
const STABLE_REGION = "main, [role=main], shreddit-feed, #right-sidebar-container, aside";
const MAX_MATCHES = 1200;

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

function identity(node: HTMLElement, legacy = false): string {
  const semanticId = node.id && !/^(?:ember\d+|radix|:r)/i.test(node.id) ? node.id : "";
  if (!legacy && semanticId) return semanticId;
  if (!legacy && node.matches(MAIN_REGION)) return node.localName + ":" + (node.getAttribute("role") ?? "");
  const post = node.matches("shreddit-post") ? node : node.querySelector("shreddit-post");
  const postId = post?.getAttribute("post-id") || post?.id;
  if (postId && /^t3_[a-z0-9]+$/i.test(postId)) return postId;
  if (semanticId) return semanticId;
  if (!legacy && node.localName === "recent-posts" && node.closest("#right-sidebar-container")) return "recent-posts";
  if (node.matches(STABLE_REGION)) return node.localName + ":" + (node.getAttribute("role") ?? "");
  const heading = node.matches(HEADINGS) ? node : node.querySelector(HEADINGS);
  return (heading?.textContent || node.getAttribute("aria-label") || node.textContent || "")
    .slice(0, 180).replace(/\s+/g, " ").trim();
}

function structureKey(node: HTMLElement): string | null {
  if (!node.parentElement) return null;
  const region = node.parentElement.closest(STABLE_REGION);
  const structure = [node.parentElement.localName, node.getAttribute("role"), region?.localName, region?.id].join("/");
  return hash(structure);
}

export function resolveAnchor(anchor: LayoutAnchor): HTMLElement | null {
  let result: HTMLElement | null = null;
  const [identityKey, structure] = anchor.signature.split(".");
  const all = document.getElementsByTagName(anchor.tag);
  const candidates = all.length <= MAX_MATCHES ? all : document.querySelectorAll(anchor.tag + "[id]");
  if (candidates.length > MAX_MATCHES) return null;
  for (const node of Array.from(candidates)) {
    if (!(node instanceof HTMLElement) || structureKey(node) !== structure ||
        (hash(identity(node)) !== identityKey && hash(identity(node, true)) !== identityKey) ||
        !isPageElement(node)) continue;
    if (result) return null;
    result = node;
  }
  return result;
}

export function anchorFor(node: HTMLElement): LayoutAnchor | null {
  if (!isPageElement(node)) return null;
  const value = identity(node);
  const structure = structureKey(node);
  if (!value || !structure || !/^[a-z][a-z0-9-]{0,39}$/.test(node.localName)) return null;
  const anchor = { tag: node.localName, signature: hash(value) + "." + structure };
  return resolveAnchor(anchor) === node ? anchor : null;
}

export function canAdjustGeometry(node: HTMLElement): boolean {
  return isPageElement(node) && node.getRootNode() === document &&
    !node.matches("a, button, summary, header, footer, h1, h2, h3, h4, td, th, tr") &&
    (node.matches(MAIN_REGION) || !node.querySelector("form, iframe, object, embed, dialog, [contenteditable=true]"));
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
    const anchors = edit.kind === "move" ? [edit.source, edit.peer] : edit.target ? [edit.target] : [];
    for (const anchor of anchors) {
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

export function applyEdit(ledger: TransactionLedger, edit: LayoutEdit): HTMLElement | null {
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
