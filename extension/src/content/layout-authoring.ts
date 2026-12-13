import { setLayoutEditorActive } from "./layout-editor-state";
import { isLayoutId, layoutSiteUrl, PAGE_VIEW_SUFFIX, readPageView, type PageView } from "../shared/saved-layouts";
import {
  APPLIES_TO, chooseLayout, listLayoutEntries, pageContext, readSiteIndex, siteIndexKey, type AppliesTo, type LayoutEntry,
} from "../shared/layout-store";
import {
  MAX_GEOMETRY_DELTA,
  MAX_LAYOUT_EDITS,
  readEnhancement,
  readGeometryDelta,
  readLayout,
  authoringUrl,
  type EditorStatus,
  type Enhancement,
  type GeometryDelta,
  type LayoutEdit,
  type LayoutAnchor,
  type PageTheme,
  type SavedLayout,
  type StylePreset,
  MAX_TEXT_SIZE,
  MIN_TEXT_SIZE,
  PAGE_THEMES,
} from "../shared/layout-authoring";
import { isAlternateSiteViewEnabled, normalizeSiteDomain } from "../shared/domain-settings";
import { getUserPreferences, STORAGE_KEYS } from "../shared/storage";
import type { Rect } from "../shared/types";
import { TransactionLedger } from "./adapters/transaction-ledger";
import {
  adjustableBlock, anchorFor, applyEdit, canAdjustGeometry, EDITOR_HOST, elementDescription, isPageElement, movablePeers, pageParent, pageStructure, pageTarget,
} from "./layout-dom";
import { inspectGeometry, previewGeometry, type ElementGeometry } from "./layout-geometry";

interface ResizeHandle {
  edge: string;
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
}

const RESIZE_HANDLES: ResizeHandle[] = [
  { edge: "top-left", x: -1, y: -1 },
  { edge: "top", x: 0, y: -1 },
  { edge: "top-right", x: 1, y: -1 },
  { edge: "left", x: -1, y: 0 },
  { edge: "right", x: 1, y: 0 },
  { edge: "bottom-left", x: -1, y: 1 },
  { edge: "bottom", x: 0, y: 1 },
  { edge: "bottom-right", x: 1, y: 1 },
];

const MARKUP = `
<style>
  :host { all:initial; color-scheme:light dark; }
  .bar, .selection-controls, .resize-handle { position:fixed; z-index:2147483647; color:light-dark(#2a272e,#f7edf0);
    background:light-dark(#fffaf7,#2f2832); border:1px solid light-dark(#ddcfc8,#62545e);
    font:13px/1.4 system-ui,sans-serif; border-radius:12px; box-shadow:0 6px 25px #0003; }
  .bar { bottom:18px; left:50%; transform:translateX(-50%); width:max-content;
    max-width:calc(100vw - 26px); padding:8px 10px; box-sizing:border-box; }
  .actions { display:flex; align-items:center; gap:5px; flex-wrap:wrap; }
  .exit { font-weight:650; }
  .exit span { font-size:16px; line-height:1; margin-right:3px; }
  button, select { background:light-dark(#fff,#39313b); color:inherit; border:1px solid light-dark(#d9cec9,#655761);
    border-radius:7px; padding:5px 8px; font:inherit; }
  button:hover:not(:disabled) { background:light-dark(#f6e8df,#51404c); }
  button:disabled, select:disabled { opacity:.5; }
  button[aria-pressed=true] { background:light-dark(#f8e4da,#573b44); border-color:light-dark(#ad5e4d,#d69483); }
  .primary { background:light-dark(#883f32,#ffbaaa); color:light-dark(#fff,#2a1714); border-color:transparent; }
  .field { display:inline-flex; align-items:center; gap:4px; }
  .add { position:relative; }
  .menu { position:absolute; bottom:calc(100% + 8px); left:0; z-index:1; display:grid; gap:4px; width:max-content;
    max-width:min(320px,calc(100vw - 32px)); padding:8px; background:light-dark(#fffaf7,#2f2832);
    border:1px solid light-dark(#ddcfc8,#62545e); border-radius:10px; box-shadow:0 6px 25px #0003; }
  .menu p { margin:0 0 2px; color:light-dark(#685d66,#d8c7d0); }
  .note-form { display:flex; gap:5px; flex-wrap:wrap; align-items:center; }
  .note-form input { width:15em; }
  .meta { margin:5px 3px 0; color:light-dark(#685d66,#d8c7d0); overflow-wrap:anywhere; }
  .outline, .changed, .hover, .destination, .ghost { position:fixed; box-sizing:border-box; pointer-events:none; z-index:2147483646; }
  .outline { border:2px dashed #3a9a79; border-radius:4px; }
  .changed { border:2px solid light-dark(#17765a,#61c8a3); border-radius:4px; }
  .hover { border:1px dashed #3a9a79; border-radius:4px; }
  .destination { background:#268767; border-radius:6px; height:4px; }
  .ghost { display:grid; place-items:center; font:600 13px system-ui,sans-serif; background:#256851da; color:#fff; border-radius:8px; }
  .selection-controls { display:flex; flex-wrap:wrap; align-items:center; gap:3px; padding:3px; border-radius:10px;
    max-width:calc(100vw - 8px); width:max-content; }
  .selection-controls button, .selection-controls select { padding:3px 7px; }
  .handle, .position-handle { touch-action:none; cursor:grab; padding:5px 8px; }
  .resize-handle { touch-action:none; width:16px; height:16px; padding:0;
    border:2px solid #3a9a79; border-radius:4px; box-shadow:0 1px 4px #0004; }
  .resize-handle[data-edge=top], .resize-handle[data-edge=bottom] { cursor:ns-resize; }
  .resize-handle[data-edge=left], .resize-handle[data-edge=right] { cursor:ew-resize; }
  .resize-handle[data-edge=top-left], .resize-handle[data-edge=bottom-right] { cursor:nwse-resize; }
  .resize-handle[data-edge=top-right], .resize-handle[data-edge=bottom-left] { cursor:nesw-resize; }
  .resize-handle:hover { background:light-dark(#e3f2eb,#33564c); }
  .save { margin-top:6px; display:flex; align-items:center; gap:5px; flex-wrap:wrap; }
  .applies { flex-basis:100%; display:flex; align-items:center; gap:4px 12px; flex-wrap:wrap; margin:0; padding:0; border:0; }
  .applies legend { float:left; padding:0 4px 0 0; }
  .applies label { display:inline-flex; align-items:center; gap:4px; }
  .applies input { width:auto; margin:0; }
  input { font:inherit; color:inherit; width:12em; background:light-dark(#fff,#39313b); border:1px solid #8d7c87;
    border-radius:6px; padding:5px; }
  [hidden] { display:none !important; }
</style>
<div class="outline" hidden></div><div class="hover" hidden></div><div class="destination" hidden></div><div class="ghost" hidden></div>
<div class="selection-controls" hidden role="group" aria-label="Adjust selected element">
  <button type="button" class="handle" hidden aria-label="Drag selected element" title="Reorder among siblings">⠿ Reorder</button>
  <button type="button" class="position-handle" hidden aria-label="Move selected element into whitespace"
    title="Drag into free space, or use arrow keys">✥ Position</button>
  <button type="button" data-action="up">Move earlier</button>
  <button type="button" data-action="down">Move later</button>
  <button type="button" data-action="hide" title="Hide this element on the page">Hide</button>
  <button type="button" data-action="collapse" title="Replace with a Show button">Collapse</button>
  <button type="button" data-action="text-smaller" aria-label="Smaller text" title="Smaller text">A−</button>
  <button type="button" data-action="text-larger" aria-label="Larger text" title="Larger text">A+</button>
  <select data-control="width" aria-label="Width" title="Width">
    <option value="">Normal width</option><option value="narrow">Narrow</option><option value="wide">Wide</option>
  </select>
  <select data-control="spacing" aria-label="Spacing" title="Spacing">
    <option value="">Normal spacing</option><option value="compact">Compact</option><option value="roomy">Roomy</option>
  </select>
  <button type="button" data-action="parent" data-advanced hidden>Select parent</button>
  <button type="button" data-action="main" data-advanced hidden>Select main section</button>
  <button type="button" class="reset-block" data-action="reset-block" hidden aria-label="Reset selected block"
    title="Reset this block’s edits">Reset</button>
</div>
${RESIZE_HANDLES.map(({ edge }) => `<button type="button" class="resize-handle" data-edge="${edge}" hidden
  aria-label="${edge === "bottom-right" ? "Resize selected element" : "Resize from " + edge.replace("-", " ")}"
  title="Resize from ${edge.replace("-", " ")}. Drag or use arrow keys."></button>`).join("")}
<section class="bar" aria-label="Layout editor" hidden>
  <div class="actions">
    <button type="button" data-action="reader" aria-pressed="false" title="Show only the page’s main content">Reader mode</button>
    <label class="field">Theme
      <select data-control="theme">
        <option value="">Default</option><option value="dark">Dark</option>
        <option value="sepia">Sepia</option><option value="contrast">High contrast</option>
      </select>
    </label>
    <span class="add">
      <button type="button" data-action="add" aria-haspopup="true" aria-expanded="false">Add ▾</button>
      <div class="menu" role="group" aria-label="Add to the page" hidden>
        <p class="menu-target"></p>
        <button type="button" data-action="add-headings">Heading index</button>
        <button type="button" data-action="add-emphasis">Emphasize headings</button>
        <button type="button" data-action="add-note">Note…</button>
        <form class="note-form" hidden>
          <label>Note text <input maxlength="320" required></label>
          <button type="submit" class="primary">Add note</button>
        </form>
      </div>
    </span>
    <button type="button" data-action="ask" title="Describe a change and preview it with on-device AI">Ask AI</button>
    <button type="button" data-action="undo">Undo</button>
    <button type="button" data-action="original" aria-pressed="false">Show original</button>
    <button type="button" class="primary" data-action="save">Save</button>
    <button type="button" class="exit" data-action="exit" aria-label="Exit layout editor"
      title="Exit and discard unsaved edits"><span aria-hidden="true">×</span> Exit</button>
  </div>
  <p class="meta" role="status"></p>
  <form class="save" hidden>
    <label>Layout name <input class="name" maxlength="60" required value="My layout"></label>
    <fieldset class="applies"><legend>Applies to</legend>
      <label><input type="radio" name="applies" value="page" checked> This page only</label>
      <label><input type="radio" name="applies" value="similar"> <span data-label="similar">Pages like this</span></label>
      <label><input type="radio" name="applies" value="site"> <span data-label="site">All of this site</span></label>
    </fieldset>
    <button type="submit" class="primary">Save</button>
    <button type="button" data-action="cancel-save">Cancel</button>
  </form>
</section>
`;

/** The element a click selects: its enclosing block when that can be adjusted, else the element itself. */
function selectable(node: HTMLElement): HTMLElement | null {
  return adjustableBlock(node) ?? (anchorFor(node) ? node : null);
}

function sameAnchor(a: LayoutAnchor, b: LayoutAnchor): boolean {
  return a.tag === b.tag && a.signature === b.signature;
}

interface Drag {
  pointer: number;
  source: HTMLElement;
  sourceRect: DOMRect;
  peers: { element: HTMLElement; rect: DOMRect }[];
  horizontal: boolean;
  offsetX: number;
  offsetY: number;
  preview: TransactionLedger;
  target: HTMLElement | null;
  side: "before" | "after";
}

type GeometryHandle = "position" | ResizeHandle;

interface GeometryDrag {
  handle: HTMLElement;
  mode: GeometryHandle;
  pointer: number;
  x: number;
  y: number;
  base: ElementGeometry;
  preview: TransactionLedger;
  delta: GeometryDelta | null;
}

interface AppliedEdit {
  edit: LayoutEdit;
  node: HTMLElement;
  ledger: TransactionLedger;
}

class LayoutEditor {
  private readonly host = document.createElement("div");
  private readonly root = this.host.attachShadow({ mode: "open" });
  private readonly ui = new AbortController();
  private key: string | null = null;
  private legacyKey: string | null = null;
  private lastUrl = location.href;
  /** Every layout saved for this website, and what this page chose among them. */
  private entries: LayoutEntry[] = [];
  private view: PageView | null = null;
  /** The layout currently shown on the page, and whether it may still be waiting for the page to load. */
  private applied: LayoutEntry | null = null;
  private incomplete = false;
  private similarIds = new Set<string>();
  /** The saved layout open in the editor; null while creating a new one. */
  private editing: LayoutEntry | null = null;
  private baseSaved: SavedLayout | null = null;
  private original = false;
  private active = false;
  private askRequest = 0;
  private advanced = false;
  private session = crypto.randomUUID();
  private revision = 0;
  private scopeLoad = 0;
  private replayTimer = 0;
  private resizeTimer = 0;
  private enabled = false;
  private siteOff = false;
  private picking = false;
  private comparing = false;
  private selected: HTMLElement | null = null;
  private pickedElement: HTMLElement | null = null;
  private draft: LayoutEdit[] = [];
  private readonly undoHistory: LayoutEdit[][] = [];
  private retained: AppliedEdit[] = [];
  private readonly changed = new Map<HTMLElement, HTMLElement>();
  private proposal: AppliedEdit | null = null;
  private drag: Drag | null = null;
  private geometryDrag: GeometryDrag | null = null;
  private suppressDragClick = false;
  private frame = 0;
  private hover: HTMLElement | null = null;
  private hoverSource: HTMLElement | null = null;
  private message = "";
  private saving = false;

  constructor() {
    this.host.id = EDITOR_HOST;
    this.root.innerHTML = MARKUP;
    document.documentElement.append(this.host);
    const { signal } = this.ui;
    this.root.addEventListener("click", (event) => this.action(event), { signal });
    this.element<HTMLFormElement>(".save").addEventListener("submit", (event) => {
      event.preventDefault();
      void this.save();
    }, { signal });
    this.element<HTMLFormElement>(".note-form").addEventListener("submit", (event) => {
      event.preventDefault();
      this.addNote();
    }, { signal });
    this.root.addEventListener("change", (event) => this.control(event), { signal });
    this.element(".handle").addEventListener("pointerdown", (event: PointerEvent) => this.startDrag(event), { signal });
    this.element(".handle").addEventListener("pointermove", (event: PointerEvent) => this.queuePointer(event), { signal });
    this.element(".handle").addEventListener("pointerup", (event: PointerEvent) => {
      if (this.drag?.pointer !== event.pointerId) return;
      this.positionDrag(event.clientX, event.clientY);
      this.endDrag(true);
    }, { signal });
    this.element(".handle").addEventListener("lostpointercapture", () => this.endDrag(false), { signal });
    for (const mode of ["position", ...RESIZE_HANDLES] as const) {
      const handle = mode === "position" ? this.element(".position-handle") :
        this.element(`.resize-handle[data-edge="${mode.edge}"]`);
      handle.addEventListener("pointerdown", (event) => this.startGeometryDrag(handle, mode, event), { signal });
      handle.addEventListener("pointermove", (event) => {
        if (this.geometryDrag?.pointer !== event.pointerId) return;
        cancelAnimationFrame(this.frame);
        this.frame = requestAnimationFrame(() => this.updateGeometryDrag(event.clientX, event.clientY));
      }, { signal });
      handle.addEventListener("pointerup", (event) => {
        if (this.geometryDrag?.pointer !== event.pointerId) return;
        this.updateGeometryDrag(event.clientX, event.clientY);
        this.endGeometryDrag(true);
      }, { signal });
      handle.addEventListener("lostpointercapture", (event: PointerEvent) => {
        if (this.geometryDrag?.handle === handle && this.geometryDrag.pointer === event.pointerId) {
          this.endGeometryDrag(false);
        }
      }, { signal });
      handle.addEventListener("keydown", (event) => this.adjustFromKeyboard(mode, event), { signal });
    }
    window.addEventListener("pointerdown", () => { this.suppressDragClick = false; }, { capture: true, signal });
    window.addEventListener("click", (event) => this.pick(event), { capture: true, signal });
    document.addEventListener("pointermove", (event) => this.hoverAt(event), { capture: true, signal });
    document.addEventListener("keydown", (event) => {
      if (!this.active || event.key !== "Escape") return;
      if (this.geometryDrag) this.endGeometryDrag(false);
      else if (this.drag) this.endDrag(false);
      else if (!this.element(".menu").hidden) this.closeMenu();
      else if (!this.element(".save").hidden) this.element(".save").hidden = true;
      else if (this.selected) this.startPicking();
      else if (this.picking) this.picking = false;
      else this.cancel();
      this.render();
      event.preventDefault();
    }, { capture: true, signal });
    window.addEventListener("scroll", (event) => {
      if (this.drag) this.endDrag(false);
      // Reallocating a clipped rail can cause an inner scroll event during a
      // preview. Only document scrolling changes the drag's viewport origin.
      if (this.geometryDrag && (event.target === document || event.target === window)) this.endGeometryDrag(false);
      this.drawSelection();
    }, { capture: true, passive: true, signal });
    window.addEventListener("resize", () => {
      if (this.drag) this.endDrag(false);
      if (this.geometryDrag) this.endGeometryDrag(false);
      this.drawSelection();
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        const edits = this.active ? this.draft : this.applied?.layout.edits;
        if (!this.drag && !this.geometryDrag && edits?.some((edit) => edit.kind === "geometry")) {
          this.applyView();
          this.render();
        }
      }, 140);
    }, { signal });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) return;
      this.endDrag(false);
      this.endGeometryDrag(false);
    }, { signal });
    window.addEventListener("pagehide", () => {
      window.clearTimeout(this.replayTimer);
      window.clearTimeout(this.resizeTimer);
      this.cancel();
    }, { signal });
    window.addEventListener("pageshow", () => void this.loadScope(), { signal });
    window.addEventListener("popstate", () => this.onRoute(), { signal });
    (window as Window & { navigation?: EventTarget }).navigation?.addEventListener("currententrychange", () => this.onRoute(), { signal });
    chrome.storage.onChanged.addListener(this.onStorage);
    chrome.runtime.onMessage.addListener(this.onMessage);
    void this.loadScope();
  }

  private element<T extends HTMLElement = HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }

  private onRoute(): boolean {
    if (location.href === this.lastUrl) return false;
    this.lastUrl = location.href;
    window.clearTimeout(this.replayTimer);
    window.clearTimeout(this.resizeTimer);
    this.active = false;
    this.entries = [];
    this.view = null;
    this.applied = null;
    this.editing = null;
    this.similarIds = new Set();
    this.original = false;
    this.resetDraft();
    this.clearApplied();
    setLayoutEditorActive(false);
    this.key = this.legacyKey = null;
    this.render();
    void this.loadScope();
    return true;
  }

  private onStorage = (changes: { [key: string]: chrome.storage.StorageChange }, area: string): void => {
    const domain = normalizeSiteDomain(location.hostname);
    const relevant = area === "local" && Object.keys(changes).some((key) => isLayoutId(key) ||
      (domain && key === siteIndexKey(domain)) || (this.key && key === this.key + PAGE_VIEW_SUFFIX));
    if (relevant || (area === "sync" && changes[STORAGE_KEYS.USER_PREFERENCES])) void this.loadScope();
  };

  /** Never rejects: the background worker or storage can be unreachable (for example after an extension reload). */
  private async loadScope(): Promise<void> {
    try {
      await this.loadScopeUnsafe();
    } catch {
      // The next route, storage or pageshow event retries.
    }
  }

  private async loadScopeUnsafe(): Promise<void> {
    const generation = ++this.scopeLoad;
    window.clearTimeout(this.replayTimer);
    const href = this.lastUrl;
    if (!authoringUrl(href)) return;
    if (!this.key) {
      const scope = await chrome.runtime.sendMessage({ type: "ALTVIEW_AUTHORING_SCOPE", url: href }) as {
        key: string;
        legacyKey: string | null;
      } | null;
      if (!scope || generation !== this.scopeLoad || location.href !== href) return;
      this.key = scope.key;
      this.legacyKey = scope.legacyKey;
    }
    const key = this.key;
    const domain = normalizeSiteDomain(location.hostname);
    if (!domain) return;
    const [prefs, local] = await Promise.all([
      getUserPreferences(), chrome.storage.local.get([siteIndexKey(domain), key + PAGE_VIEW_SUFFIX]),
    ]);
    if (generation !== this.scopeLoad || location.href !== href) return;
    // The per-site "AltView" switch also governs saved layouts; with it off the page stays original.
    this.advanced = prefs.advancedEditing;
    this.siteOff = !isAlternateSiteViewEnabled(location.hostname, prefs, []);
    this.enabled = prefs.enabled && !this.siteOff;
    if (!this.enabled) {
      this.active = false;
      this.resetDraft();
      this.clearApplied();
      setLayoutEditorActive(false);
      this.render();
      return;
    }
    const ids = readSiteIndex(local[siteIndexKey(domain)]).map(({ id }) => id);
    const records = ids.length ? await chrome.storage.local.get(ids) : {};
    if (generation !== this.scopeLoad || location.href !== href) return;
    this.entries = listLayoutEntries(records);
    this.view = readPageView(local[key + PAGE_VIEW_SUFFIX]);
    if (!this.active) this.replaySaved(generation, 0);
    this.render();
  }

  private replaySaved(generation: number, attempt: number): void {
    if (generation !== this.scopeLoad || this.active || location.href !== this.lastUrl) return;
    this.applyView();
    // Reddit can hydrate its post list after the content script starts.
    if (this.incomplete && attempt < 3) {
      this.replayTimer = window.setTimeout(() => this.replaySaved(generation, attempt + 1), 350 * (attempt + 1));
    }
  }

  private status(): EditorStatus {
    return {
      active: this.active,
      askRequest: this.askRequest,
      selection: elementDescription(this.selected && isPageElement(this.selected) ? this.selected : null),
      revision: this.revision,
      saved: this.applied?.layout.name ?? null,
      original: this.original,
      similar: [...this.similarIds],
      preview: this.proposal !== null,
      session: this.session,
    };
  }

  private onMessage = (message: unknown, sender: chrome.runtime.MessageSender, reply: (response: unknown) => void): boolean => {
    if (sender.id !== chrome.runtime.id || !message || typeof message !== "object") return false;
    const data = message as Record<string, unknown>;
    if (!sender.tab && data.type === "ALTVIEW_AUTHORING_ROUTE") {
      if (!this.onRoute() && !this.key) void this.loadScope();
      return false;
    }
    if (sender.url?.split(/[?#]/, 1)[0] !== chrome.runtime.getURL("config.html")) return false;
    if (data.channel !== "altview-authoring") return false;
    this.onRoute();
    if (!authoringUrl(location.href)) return false;
    if (data.command === "status") {
      reply({ ok: true, state: this.status() });
      return false;
    }
    if (data.command === "start") {
      void this.loadScope().then(() => {
        if (data.url !== location.href) {
          reply({ ok: false, reason: "The URL changed. Try again on the new page." });
          return;
        }
        const editId = typeof data.layout === "string" ? data.layout : undefined;
        if (editId && !this.entries.some((entry) => entry.id === editId)) {
          reply({ ok: false, reason: "That layout was not found. Reload the page and try again." });
          return;
        }
        if (!this.key) {
          reply({ ok: false, reason: "AltView could not load this page’s layout settings. Reload the page and try again." });
          return;
        }
        if (!this.enabled) {
          reply({ ok: false, reason: this.siteOff ? "AltView is off for this website. Turn it on in Site preferences to create a layout." : "Turn on AltView to create a layout." });
          return;
        }
        if (!pageTarget()) {
          reply({ ok: false, reason: "The page is not ready. Finish loading it and try again." });
          return;
        }
        if (!this.active) this.begin(editId);
        reply({ ok: true, state: this.status() });
      }).catch(() => reply({ ok: false, reason: "Could not open creation mode." }));
      return true;
    }
    if (!this.active) {
      reply({ ok: false, reason: "Start editing the page layout first." });
      return false;
    }
    if (data.command === "preview") {
      if (data.session !== this.session || data.revision !== this.revision ||
          this.comparing || this.saving) {
        reply({ ok: false, reason: "The edit or selection changed. Try the request again." });
      } else {
        const enhancement = readEnhancement(data.enhancement);
        const ok = enhancement !== null && this.previewEnhancement(enhancement, data.scope === "page");
        reply({ ok, reason: ok ? undefined : this.message, state: this.status() });
      }
    }
    if (data.command === "keep" || data.command === "revert") {
      if (data.session !== this.session || data.revision !== this.revision || !this.proposal) {
        reply({ ok: false, reason: "This preview is no longer active." });
        return false;
      }
      if (data.command === "keep") this.keepEnhancement();
      else this.clearProposal();
      this.revision++;
      this.render();
      reply({ ok: true, state: this.status() });
    }
    return false;
  };

  private begin(editId?: string): void {
    this.session = crypto.randomUUID();
    this.revision++;
    this.active = true;
    this.editing = this.entries.find((entry) => entry.id === editId) ?? null;
    this.baseSaved = this.editing?.layout ?? null;
    this.askRequest = 0;
    this.draft = this.editing?.layout.edits.slice() ?? [];
    this.clearApplied();
    setLayoutEditorActive(true);
    this.picking = true;
    this.message = "";
    const names = new Set(this.entries.map((entry) => entry.layout.name));
    let name = "My layout";
    for (let number = 2; !this.editing && names.has(name); number++) name = "My layout " + number;
    this.element<HTMLInputElement>(".save .name").value = this.editing?.layout.name ?? name;
    const site = normalizeSiteDomain(location.hostname) ?? location.hostname;
    this.element('[data-label="similar"]').textContent = "Pages like this on " + site;
    this.element('[data-label="site"]').textContent = "All of " + site;
    this.setAppliesTo(this.editing?.appliesTo ?? "page");
    this.applyView();
    this.render();
  }

  private setAppliesTo(value: AppliesTo): void {
    for (const radio of this.root.querySelectorAll<HTMLInputElement>('.applies input[type="radio"]')) {
      radio.checked = radio.value === value;
    }
  }

  private appliesTo(): AppliesTo {
    const value = this.root.querySelector<HTMLInputElement>('.applies input[type="radio"]:checked')?.value;
    return APPLIES_TO.find((option) => option === value) ?? "page";
  }

  private resetDraft(): void {
    this.clearProposal();
    this.endDrag(false);
    this.endGeometryDrag(false);
    this.comparing = false;
    this.picking = false;
    this.selected = this.pickedElement = this.hover = this.hoverSource = null;
    this.draft = [];
    this.undoHistory.length = 0;
    this.message = "";
    this.revision++;
    this.element(".save").hidden = true;
    this.closeMenu();
  }

  private cancel(): void {
    if (!this.active) return;
    this.active = false;
    this.resetDraft();
    this.applyView();
    setLayoutEditorActive(false);
    this.render();
  }

  private clearApplied(): void {
    this.clearProposal();
    for (const { ledger } of this.retained.reverse()) ledger.restore();
    this.retained = [];
    for (const outline of this.changed.values()) outline.remove();
    this.changed.clear();
  }

  private applyView(): number {
    this.clearApplied();
    this.incomplete = false;
    if (!this.active) this.applied = null;
    if (!this.enabled || this.comparing) return 0;
    if (!pageTarget()) {
      this.incomplete = !this.active;
      return 0;
    }
    if (this.active) {
      for (const edit of this.draft) {
        const applied = this.tryEdit(edit);
        if (applied) this.retain(applied);
      }
      return this.retained.length;
    }
    const ctx = this.key && pageContext(this.lastUrl, this.key, this.legacyKey, (entry) => {
      const match = !!entry.layout.structure && entry.layout.edits.length > 0 &&
        pageStructure(entry.layout.edits) === entry.layout.structure;
      if (match) this.similarIds.add(entry.id);
      return match;
    });
    this.similarIds = new Set();
    if (!ctx) return 0;
    const { ordered, choice } = chooseLayout(this.entries, this.view, ctx);
    this.original = choice === "original" || choice === "built-in";
    if (choice !== "layout") {
      // A page with the same structure can still be loading.
      this.incomplete = choice === "none" && this.entries.some((entry) => entry.enabled && entry.appliesTo === "similar");
      return 0;
    }
    this.incomplete = true;
    for (const entry of ordered) {
      for (const edit of entry.layout.edits) {
        const applied = this.tryEdit(edit);
        if (applied) this.retain(applied);
      }
      // A layout reused on another page only fits when every edit finds its place.
      const exact = entry.pageKey === this.key || (entry.legacyKey && entry.legacyKey === this.legacyKey);
      if (entry.appliesTo === "similar" && !exact && this.retained.length !== entry.layout.edits.length) {
        this.clearApplied();
        continue;
      }
      this.applied = entry;
      this.incomplete = this.retained.length < entry.layout.edits.length;
      break;
    }
    return this.retained.length;
  }

  private tryEdit(edit: LayoutEdit): AppliedEdit | null {
    const ledger = new TransactionLedger();
    try {
      const node = applyEdit(ledger, edit);
      if (node) return { edit, node, ledger };
    } catch {
      // The site can replace a destination while an edit is being applied.
    }
    ledger.restore();
    return null;
  }

  private retain(applied: AppliedEdit): void {
    this.retained.push(applied);
    const { node, edit } = applied;
    if (!this.active || edit.kind === "enhance" || edit.kind === "hide" || edit.kind === "collapse" ||
        edit.kind === "page" || this.changed.has(node)) return;
    const outline = document.createElement("div");
    outline.className = "changed";
    outline.setAttribute("aria-hidden", "true");
    this.root.prepend(outline);
    this.changed.set(node, outline);
  }

  private rememberDraft(draft = this.draft): void {
    this.undoHistory.push(draft);
    if (this.undoHistory.length > MAX_LAYOUT_EDITS) this.undoHistory.shift();
  }

  private recordEdit(applied: AppliedEdit): void {
    this.rememberDraft();
    this.draft = [...this.draft, applied.edit];
    this.retain(applied);
  }

  private resetSelected(): void {
    if (!this.selected || !this.changed.has(this.selected) || this.comparing || this.drag || this.geometryDrag) return;
    const previous = this.draft;
    const blockEdits = new Set(this.retained
      .filter(({ node, edit }) => node === this.selected && (edit.kind !== "enhance" || edit.target))
      .map(({ edit }) => edit));
    const kept = this.retained.map(({ edit }) => edit).filter(edit => !blockEdits.has(edit));
    this.draft = previous.filter(edit => !blockEdits.has(edit));
    this.applyView();
    const applied = new Set(this.retained.map(({ edit }) => edit));
    if (kept.some(edit => !applied.has(edit))) {
      this.draft = previous;
      this.applyView();
      this.message = "Another block uses the space freed by this edit. Reset that block first.";
      return;
    }
    this.rememberDraft(previous);
    this.revision++;
    this.message = "Block reset. Use Undo to restore its edits.";
  }

  private canSave(): boolean {
    return !!this.draft.length || !!this.baseSaved?.edits.length && !!this.undoHistory.length;
  }

  private clearProposal(): void {
    this.proposal?.ledger.restore();
    this.proposal = null;
  }

  private previewEnhancement(enhancement: Enhancement, wholePage: boolean): boolean {
    this.clearProposal();
    this.revision++;
    const target = wholePage ? null : this.selected && anchorFor(this.selected);
    if (!wholePage && !target) {
      this.message = "Pick a recognizable element, or use the whole page scope.";
      this.render();
      return false;
    }
    if (this.draft.length >= MAX_LAYOUT_EDITS) {
      this.message = "This layout already has the maximum number of edits.";
      this.render();
      return false;
    }
    const edit: LayoutEdit = { kind: "enhance", target, enhancement };
    this.proposal = this.tryEdit(edit);
    const ok = this.proposal !== null;
    this.message = ok ? "Enhancement preview. Keep it or revert it in the Configuration Center."
      : "That enhancement does not fit this selection.";
    this.render();
    return ok;
  }

  private keepEnhancement(): void {
    if (!this.proposal) return;
    this.recordEdit(this.proposal);
    this.proposal = null;
    this.message = "Kept in the draft.";
  }

  private pointTarget(event: MouseEvent): HTMLElement | null {
    if (event.composedPath().includes(this.host)) return null;
    return event.composedPath().find(isPageElement) ?? null;
  }

  private pick(event: MouseEvent): void {
    if (this.suppressDragClick && event.detail > 0) {
      // A canceled gesture can release capture before the browser dispatches click.
      this.suppressDragClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (!this.active || this.comparing || this.saving || (!this.picking && !this.selected)) return;
    const path = event.composedPath();
    if (path.includes(this.host)) return;
    // A collapsed block's Show button keeps working while editing.
    if (path.some((node) => node instanceof HTMLElement && node.hasAttribute("data-altview-toggle"))) return;
    this.closeMenu();
    event.preventDefault();
    event.stopImmediatePropagation();
    if (this.picking) {
      const node = path.find(isPageElement);
      if (node) this.select(node);
      else this.startPicking();
    } else if (this.selected && !path.includes(this.selected)) {
      this.startPicking();
    }
    this.render();
  }

  private select(node: HTMLElement): void {
    this.clearProposal();
    this.pickedElement = node;
    this.selected = selectable(node);
    this.picking = !this.selected;
    this.hover = this.hoverSource = null;
    this.revision++;
    this.message = this.selected ? "" : "AltView can’t edit that element. Try another one.";
  }

  private startPicking(): void {
    this.clearProposal();
    this.selected = this.pickedElement = this.hover = this.hoverSource = null;
    this.picking = true;
    this.revision++;
    this.message = "";
  }

  private mainSectionForSelection(): HTMLElement | null {
    const main = this.selected?.closest<HTMLElement>("main, [role=main], #main-content");
    return main && main !== this.selected && adjustableBlock(main) === main ? main : null;
  }

  private hoverAt(event: PointerEvent): void {
    if (!this.active || !this.picking || this.comparing || this.drag || this.geometryDrag) return;
    const node = this.pointTarget(event);
    if (node === this.hoverSource) return;
    this.hoverSource = node;
    this.hover = node && selectable(node);
    this.outline(this.element(".hover"), this.hover?.getBoundingClientRect());
  }

  private outline(element: HTMLElement, rect: Rect | undefined): void {
    element.hidden = !rect || rect.width <= 0 || rect.height <= 0;
    if (!rect || element.hidden) return;
    Object.assign(element.style, {
      top: rect.y + "px", left: rect.x + "px", width: rect.width + "px", height: rect.height + "px",
    });
  }

  private drawSelection(): void {
    const node = this.active && !this.comparing && !this.drag && this.selected?.isConnected ? this.selected : null;
    const measured = node && inspectGeometry(node);
    const rect = measured?.visible ?? node?.getBoundingClientRect();
    for (const [changed, outline] of this.changed) {
      this.outline(outline, this.active && !this.comparing && changed.isConnected
        ? (changed === node ? rect : inspectGeometry(changed)?.visible ?? changed.getBoundingClientRect())
        : undefined);
    }
    this.outline(this.element(".outline"), node && !this.changed.has(node) ? rect : undefined);
    this.outline(this.element(".hover"), this.hover !== node && this.picking && this.active
      ? this.hover?.getBoundingClientRect() : undefined);
    if (this.drag) return;
    const handles = this.element(".selection-controls");
    const reorder = this.element(".handle");
    const position = this.element(".position-handle");
    const reset = this.element<HTMLButtonElement>(".reset-block");
    const visible = !!rect && rect.width > 0 && rect.height > 0 &&
      rect.y + rect.height > 0 && rect.y < innerHeight;
    const geometry = visible && !!node && (this.geometryDrag !== null ||
      !!measured && canAdjustGeometry(node) && !!anchorFor(node));
    reorder.hidden = !visible || !node || movablePeers(node).length === 0;
    position.hidden = !geometry;
    reset.hidden = !visible || !node || !this.changed.has(node);
    reset.disabled = this.saving || this.geometryDrag !== null;
    handles.hidden = !visible || !node;
    if (rect && !handles.hidden) {
      // Above the selection, else inside its top edge when it is tall enough, else below it.
      const height = handles.offsetHeight;
      handles.style.top = (rect.y - height - 4 >= 4 ? rect.y - height - 4 :
        rect.height >= height * 2 ? Math.max(4, rect.y + 4) :
        rect.y + rect.height + 4 + height <= innerHeight ? rect.y + rect.height + 4 : Math.max(4, rect.y + 4)) + "px";
      handles.style.left = Math.max(4, Math.min(innerWidth - handles.offsetWidth - 4, rect.x)) + "px";
    }
    const maxY = Math.max(10, this.element(".bar").getBoundingClientRect().top - 12);
    for (const handle of RESIZE_HANDLES) {
      const resize = this.element(`.resize-handle[data-edge="${handle.edge}"]`);
      resize.hidden = !geometry && this.geometryDrag?.mode !== handle;
      if (!rect || resize.hidden) continue;
      const left = Math.max(10, Math.min(innerWidth - 10, rect.x));
      const right = Math.max(left, Math.min(innerWidth - 10, rect.x + rect.width));
      const top = Math.max(10, Math.min(maxY, rect.y));
      const bottom = Math.max(top, Math.min(maxY, rect.y + rect.height));
      resize.style.left = (handle.x === -1 ? left - 8 : handle.x === 1 ? right - 8 : (left + right) / 2 - 8) + "px";
      resize.style.top = (handle.y === -1 ? top - 8 : handle.y === 1 ? bottom - 8 : (top + bottom) / 2 - 8) + "px";
    }
  }

  private stylePreset(): StylePreset {
    const target = this.selected && anchorFor(this.selected);
    const edit = target && this.draft.find((entry) => entry.kind === "style" && sameAnchor(entry.target, target));
    return edit && edit.kind === "style" ? edit.preset : {};
  }

  private pageEdit(): Extract<LayoutEdit, { kind: "page" }> | undefined {
    return this.draft.find((edit): edit is Extract<LayoutEdit, { kind: "page" }> => edit.kind === "page");
  }

  private render(): void {
    this.element(".bar").hidden = !this.active;
    if (this.active) {
      const button = (name: string) => this.element<HTMLButtonElement>('[data-action="' + name + '"]');
      const busy = this.comparing || this.saving;
      const peerCount = this.selected ? movablePeers(this.selected).length : 0;
      const selectionControls = ["hide", "collapse", "text-smaller", "text-larger"];
      button("up").disabled = button("down").disabled = busy || !peerCount;
      for (const name of selectionControls) button(name).disabled = busy || !this.selected;
      const preset = this.stylePreset();
      button("text-smaller").disabled ||= (preset.textSize ?? 0) <= MIN_TEXT_SIZE;
      button("text-larger").disabled ||= (preset.textSize ?? 0) >= MAX_TEXT_SIZE;
      for (const name of ["width", "spacing"] as const) {
        const select = this.element<HTMLSelectElement>(`[data-control="${name}"]`);
        select.disabled = busy || !this.selected;
        select.value = preset[name] === "full" ? "wide" : preset[name] ?? "";
      }
      // Select parent and Select main section are advanced controls.
      button("parent").hidden = !this.advanced;
      button("parent").disabled = !this.selected || !pageParent(this.selected) || busy;
      button("main").hidden = !this.advanced || busy || !this.mainSectionForSelection();
      button("main").disabled = this.saving;
      button("undo").disabled = (!this.draft.length && !this.undoHistory.length) || this.saving;
      const page = this.pageEdit();
      button("reader").disabled = busy || !!this.proposal;
      button("reader").setAttribute("aria-pressed", String(!!page?.reader));
      const theme = this.element<HTMLSelectElement>('[data-control="theme"]');
      theme.disabled = busy || !!this.proposal;
      theme.value = page?.theme ?? "";
      const saveOpen = !this.element(".save").hidden && this.canSave();
      if (!this.canSave()) this.element(".save").hidden = true;
      button("save").hidden = saveOpen;
      button("save").disabled = !this.canSave() || this.comparing || !!this.proposal || this.saving;
      this.element(".save button[type=submit]").toggleAttribute("disabled", this.saving);
      button("exit").disabled = this.saving;
      button("add").disabled = busy || !!this.proposal;
      if (button("add").disabled) this.closeMenu();
      button("ask").disabled = this.saving;
      button("original").setAttribute("aria-pressed", String(this.comparing));
      button("original").textContent = this.comparing ? "Show draft" : "Show original";
      const selected = elementDescription(this.selected);
      this.element(".menu-target").textContent = selected ? "Adds to the selected " + selected + "." : "Adds to the whole page.";
      this.element(".meta").textContent = this.message || (this.comparing ? "Showing the original page." :
        this.picking && !selected ? "Click an element on the page to edit it. Press Escape to stop." :
          selected ? selected + " selected. Use the buttons beside it, or drag its handles." :
            "Pick an element, or use the toolbar for page-wide changes.");
    }
    this.drawSelection();
  }

  private closeMenu(): void {
    this.element(".menu").hidden = true;
    this.element(".note-form").hidden = true;
    this.element('[data-action="add"]').setAttribute("aria-expanded", "false");
  }

  private action(event: Event): void {
    if (this.saving) return;
    const action = (event.target as HTMLElement).closest<HTMLButtonElement>("button")?.dataset.action;
    if (!action) return;
    this.message = "";
    if (action !== "add" && action !== "add-note") this.closeMenu();
    switch (action) {
      case "ask":
        this.askRequest++;
        this.revision++;
        void chrome.runtime.sendMessage({ type: "ALTVIEW_AUTHORING_OPEN_PANEL" }).catch(() => {});
        break;
      case "add": {
        const menu = this.element(".menu");
        menu.hidden = !menu.hidden;
        this.element('[data-action="add"]').setAttribute("aria-expanded", String(!menu.hidden));
        break;
      }
      case "add-headings": this.addEnhancement({ kind: "headings" }); break;
      case "add-emphasis": this.addEnhancement({ kind: "emphasis" }); break;
      case "add-note": {
        const form = this.element(".note-form");
        form.hidden = !form.hidden;
        if (!form.hidden) this.element<HTMLInputElement>(".note-form input").focus();
        break;
      }
      case "reader": this.setPage({ reader: !this.pageEdit()?.reader }); break;
      case "hide": this.hideSelected(); break;
      case "collapse": this.collapseSelected(); break;
      case "text-smaller": case "text-larger": {
        const step = (this.stylePreset().textSize ?? 0) + (action === "text-larger" ? 1 : -1);
        this.setStyle({ textSize: Math.max(MIN_TEXT_SIZE, Math.min(MAX_TEXT_SIZE, step)) });
        break;
      }
      case "parent": {
        const parent = this.selected && pageParent(this.selected);
        if (parent) this.select(parent);
        break;
      }
      case "main": {
        const main = this.mainSectionForSelection();
        if (main) this.select(main);
        break;
      }
      case "reset-block": this.resetSelected(); break;
      case "up": case "down": this.moveBy(action === "up" ? -1 : 1); break;
      case "undo":
        this.draft = this.undoHistory.pop() ?? this.draft.slice(0, -1);
        this.revision++;
        this.applyView();
        break;
      case "original": this.comparing = !this.comparing; this.revision++; this.applyView(); break;
      case "save":
        this.element(".save").hidden = false;
        this.render();
        this.element<HTMLInputElement>(".save .name").focus();
        break;
      case "cancel-save": this.element(".save").hidden = true; break;
      case "exit": this.cancel(); break;
    }
    this.render();
  }

  /** Width and spacing come from selects; the theme select is page-wide. */
  private control(event: Event): void {
    const select = (event.target as HTMLElement).closest<HTMLSelectElement>("select[data-control]");
    if (!select || this.saving || this.comparing) return;
    this.message = "";
    const value = select.value;
    if (select.dataset.control === "theme") {
      this.setPage({ theme: PAGE_THEMES.find((theme) => theme === value) ?? null });
    } else if (select.dataset.control === "width") {
      this.setStyle({ width: value === "narrow" || value === "wide" ? value : null });
    } else if (select.dataset.control === "spacing") {
      this.setStyle({ spacing: value === "compact" || value === "roomy" ? value : null });
    }
    this.render();
  }

  /** Records an edit that applied cleanly; undoable like every other edit. */
  private addEdit(edit: LayoutEdit, failure: string): AppliedEdit | null {
    if (this.draft.length >= MAX_LAYOUT_EDITS) {
      this.message = "This layout already has the maximum number of edits.";
      return null;
    }
    const applied = this.tryEdit(edit);
    if (!applied) {
      this.message = failure;
      return null;
    }
    this.recordEdit(applied);
    this.revision++;
    return applied;
  }

  /**
   * Swaps in a changed draft and replays it. The change is kept only when every edit still
   * applies; otherwise the previous draft is restored.
   */
  private commitDraft(next: LayoutEdit[], failure: string): boolean {
    if (next.length > MAX_LAYOUT_EDITS) {
      this.message = "This layout already has the maximum number of edits.";
      return false;
    }
    const previous = this.draft;
    this.draft = next;
    this.applyView();
    const applied = new Set(this.retained.map(({ edit }) => edit));
    if (next.some((edit) => !applied.has(edit))) {
      this.draft = previous;
      this.applyView();
      this.message = failure;
      return false;
    }
    this.rememberDraft(previous);
    this.revision++;
    if (this.selected && !isPageElement(this.selected)) this.startPicking();
    return true;
  }

  private selectedTarget(): LayoutAnchor | null {
    const target = this.selected && anchorFor(this.selected);
    if (!target) this.message = "AltView could not identify this element for future visits.";
    return target;
  }

  private hideSelected(): void {
    const target = this.selectedTarget();
    if (!target || !this.addEdit({ kind: "hide", target }, "This element can’t be hidden safely.")) return;
    this.startPicking();
    this.message = "Hidden. Use Undo to bring it back.";
  }

  private collapseSelected(): void {
    const target = this.selectedTarget();
    if (!target || !this.addEdit({ kind: "collapse", target }, "This element can’t be collapsed safely.")) return;
    this.startPicking();
    this.message = "Collapsed. Use its Show button on the page to open it.";
  }

  /** Merges a change into the element's single style edit; an empty preset removes the edit. */
  private setStyle(patch: { [K in keyof StylePreset]: StylePreset[K] | null }): void {
    const target = this.selectedTarget();
    if (!target) return;
    const index = this.draft.findIndex((edit) => edit.kind === "style" && sameAnchor(edit.target, target));
    const existing = this.draft[index];
    const preset: StylePreset = { ...(existing?.kind === "style" ? existing.preset : {}) };
    for (const [key, value] of Object.entries(patch) as [keyof StylePreset, unknown][]) {
      if (value === null || value === undefined || value === 0) delete preset[key];
      else (preset as Record<string, unknown>)[key] = value;
    }
    const next = this.draft.slice();
    const edit: LayoutEdit | null = Object.keys(preset).length ? { kind: "style", target, preset } : null;
    if (index >= 0) {
      if (edit) next[index] = edit;
      else next.splice(index, 1);
    } else if (edit) next.push(edit);
    else return;
    if (this.commitDraft(next, "That change does not fit this element.") && patch.textSize !== undefined) {
      this.message = "Text size " + (100 + (preset.textSize ?? 0) * 10) + "%.";
    }
  }

  /** The page edit is single: reader mode and theme share it. */
  private setPage(patch: { reader?: boolean; theme?: PageTheme | null }): void {
    const index = this.draft.findIndex((edit) => edit.kind === "page");
    const existing = this.draft[index];
    const current = existing?.kind === "page" ? existing : undefined;
    const reader = patch.reader ?? current?.reader ?? false;
    const theme = patch.theme === undefined ? current?.theme : patch.theme ?? undefined;
    const edit: LayoutEdit | null = reader || theme ? {
      kind: "page", ...(reader ? { reader: true as const } : {}), ...(theme ? { theme } : {}),
    } : null;
    const next = this.draft.slice();
    if (index >= 0) {
      if (edit) next[index] = edit;
      else next.splice(index, 1);
    } else if (edit) next.push(edit);
    else return;
    this.commitDraft(next, patch.reader ? "This page has no main content to show on its own." : "That theme could not be applied.");
  }

  private addEnhancement(enhancement: Enhancement): void {
    const selected = this.selected;
    const target = selected ? anchorFor(selected) : null;
    if (selected && !target) {
      this.message = "AltView could not identify this element for future visits.";
      return;
    }
    if (this.addEdit({ kind: "enhance", target, enhancement }, "That does not fit here. Try another element or the whole page.")) {
      this.message = enhancement.kind === "note" ? "Note added." : "Added.";
    }
  }

  private addNote(): void {
    const input = this.element<HTMLInputElement>(".note-form input");
    const text = input.value.trim();
    if (!text) return;
    this.message = "";
    this.addEnhancement({ kind: "note", text });
    if (this.message === "Note added.") {
      input.value = "";
      this.closeMenu();
    }
    this.render();
  }

  private moveBy(direction: -1 | 1): void {
    const source = this.selected;
    if (!source) return;
    const peers = movablePeers(source);
    const before = peers.filter((peer) => Boolean(peer.compareDocumentPosition(source) & Node.DOCUMENT_POSITION_FOLLOWING));
    const peer = direction === -1 ? before.at(-1) : peers[before.length];
    if (peer) this.recordMove(source, peer, direction === -1 ? "before" : "after");
  }

  private recordMove(source: HTMLElement, peer: HTMLElement, side: "before" | "after"): void {
    if (this.draft.length >= MAX_LAYOUT_EDITS) {
      this.message = "This layout already has the maximum number of edits.";
      return;
    }
    const sourceAnchor = anchorFor(source);
    const peerAnchor = anchorFor(peer);
    if (!sourceAnchor || !peerAnchor) {
      this.message = "These elements can’t be uniquely recognized on a later visit. Try their parent sections.";
      return;
    }
    if (source.parentElement === peer.parentElement &&
        (side === "before" ? source.nextElementSibling === peer : peer.nextElementSibling === source)) return;
    const edit: LayoutEdit = { kind: "move", source: sourceAnchor, peer: peerAnchor, side };
    const applied = this.tryEdit(edit);
    if (!applied) {
      this.message = "The surrounding page could not safely fit this move.";
      return;
    }
    this.recordEdit(applied);
    this.revision++;
    this.picking = true;
    this.message = elementDescription(source) + " moved. Click another element to continue.";
  }

  private startDrag(event: PointerEvent): void {
    const source = this.selected;
    if (!this.active || this.saving || this.comparing || !source || this.drag || this.geometryDrag || event.button !== 0) return;
    const peers = movablePeers(source).filter((peer) => anchorFor(peer));
    if (!anchorFor(source) || !peers.length) {
      this.message = "Pick a section with identifiable siblings to drag.";
      this.render();
      return;
    }
    const sourceRect = source.getBoundingClientRect();
    const boxes = peers.map((element) => ({ element, rect: element.getBoundingClientRect() }));
    const first = boxes[0].rect;
    const horizontal = Math.abs(first.top - sourceRect.top) < sourceRect.height / 2 &&
      Math.abs(first.left - sourceRect.left) > sourceRect.width / 2;
    this.drag = {
      pointer: event.pointerId, source, sourceRect, peers: boxes, horizontal,
      offsetX: event.clientX - sourceRect.left, offsetY: event.clientY - sourceRect.top,
      preview: new TransactionLedger(), target: null, side: "before",
    };
    this.suppressDragClick = true;
    this.element(".handle").setPointerCapture(event.pointerId);
    this.drag.preview.setStyle(source, "opacity", "0.24", "important");
    const ghost = this.element(".ghost");
    ghost.hidden = false;
    ghost.textContent = elementDescription(source);
    this.drawSelection();
    this.positionDrag(event.clientX, event.clientY);
    event.preventDefault();
  }

  private queuePointer(event: PointerEvent): void {
    if (this.drag?.pointer !== event.pointerId) return;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.positionDrag(event.clientX, event.clientY));
  }

  private positionDrag(x: number, y: number): void {
    const drag = this.drag;
    if (!drag) return;
    const ghost = this.element(".ghost");
    Object.assign(ghost.style, {
      left: x - drag.offsetX + "px", top: y - drag.offsetY + "px",
      width: drag.sourceRect.width + "px", height: drag.sourceRect.height + "px",
    });
    const target = drag.peers.find(({ rect }) => x >= rect.left - 8 && x <= rect.right + 8 &&
      y >= rect.top - 8 && y <= rect.bottom + 8);
    const axis = drag.horizontal ? x : y;
    const side = target && axis > (drag.horizontal ? target.rect.left + target.rect.width / 2 :
      target.rect.top + target.rect.height / 2) ? "after" : "before";
    if ((target?.element ?? null) === drag.target && side === drag.side) return;
    drag.preview.restore();
    drag.preview.setStyle(drag.source, "opacity", "0.24", "important");
    drag.target = target?.element ?? null;
    drag.side = side;
    const line = this.element(".destination");
    line.hidden = !target;
    if (!target) return;
    const sourceIndex = drag.horizontal ? drag.sourceRect.left : drag.sourceRect.top;
    const targetIndex = drag.horizontal ? target.rect.left : target.rect.top;
    const forward = targetIndex > sourceIndex;
    const size = drag.horizontal ? drag.sourceRect.width : drag.sourceRect.height;
    for (const peer of drag.peers) {
      const index = drag.horizontal ? peer.rect.left : peer.rect.top;
      const inside = forward ? index > sourceIndex && (side === "after" ? index <= targetIndex : index < targetIndex)
        : index < sourceIndex && (side === "before" ? index >= targetIndex : index > targetIndex);
      if (!inside) continue;
      const delta = (forward ? -1 : 1) * size;
      drag.preview.setStyle(peer.element, "translate", drag.horizontal ? delta + "px 0px" : "0px " + delta + "px", "important");
    }
    Object.assign(line.style, drag.horizontal ? {
      left: (side === "before" ? target.rect.left : target.rect.right) + "px",
      top: target.rect.top + "px", width: "4px", height: target.rect.height + "px",
    } : {
      left: target.rect.left + "px", top: (side === "before" ? target.rect.top : target.rect.bottom) + "px",
      width: target.rect.width + "px", height: "4px",
    });
  }

  private endDrag(commit: boolean): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    cancelAnimationFrame(this.frame);
    drag.preview.restore();
    this.element(".ghost").hidden = this.element(".destination").hidden = true;
    const handle = this.element(".handle");
    if (handle.hasPointerCapture(drag.pointer)) handle.releasePointerCapture(drag.pointer);
    if (commit && drag.target) this.recordMove(drag.source, drag.target, drag.side);
    this.render();
  }

  private startGeometryDrag(handle: HTMLElement, mode: GeometryHandle, event: PointerEvent): void {
    const node = this.selected;
    if (!this.active || this.saving || this.comparing ||
        this.drag || this.geometryDrag || event.button !== 0 || !node || !canAdjustGeometry(node)) return;
    const base = inspectGeometry(node);
    if (!base || !anchorFor(node)) {
      this.message = "Select a recognizable block to position or resize it.";
      this.render();
      return;
    }
    this.geometryDrag = {
      handle, mode, pointer: event.pointerId, x: event.clientX, y: event.clientY,
      base, preview: new TransactionLedger(), delta: null,
    };
    this.suppressDragClick = true;
    this.picking = false;
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  private geometryDelta(mode: GeometryHandle, x: number, y: number): GeometryDelta | null {
    const clamp = (value: number) => Math.max(-MAX_GEOMETRY_DELTA, Math.min(MAX_GEOMETRY_DELTA, Math.round(value)));
    x = clamp(x);
    y = clamp(y);
    return readGeometryDelta(mode === "position"
      ? { x, y, width: 0, height: 0 }
      : { x: mode.x === -1 ? x : 0, y: mode.y === -1 ? y : 0, width: x * mode.x, height: y * mode.y });
  }

  private updateGeometryDrag(x: number, y: number): void {
    const drag = this.geometryDrag;
    if (!drag) return;
    const delta = this.geometryDelta(drag.mode, x - drag.x, y - drag.y);
    drag.preview.restore();
    if (!delta) {
      drag.delta = null;
    } else if (previewGeometry(drag.preview, drag.base, delta)) {
      drag.delta = delta;
      const rect = drag.base.node.getBoundingClientRect();
      this.message = drag.mode === "position" ? `Offset from start: ${delta.x}, ${delta.y} px.` :
        `Size: ${Math.round(rect.width)} × ${Math.round(rect.height)} px.`;
    } else {
      drag.preview.restore();
      if (drag.delta) {
        if (!previewGeometry(drag.preview, drag.base, drag.delta)) {
          drag.preview.restore();
          drag.delta = null;
        }
      }
      this.message = "The edge of the available space. Release to keep the last clear position or size.";
    }
    this.element(".meta").textContent = this.message;
    this.drawSelection();
  }

  private endGeometryDrag(commit: boolean): void {
    const drag = this.geometryDrag;
    if (!drag) return;
    this.geometryDrag = null;
    cancelAnimationFrame(this.frame);
    drag.preview.restore();
    if (drag.handle.hasPointerCapture(drag.pointer)) drag.handle.releasePointerCapture(drag.pointer);
    if (commit && drag.delta) this.recordGeometry(drag.base.node, drag.delta);
    else if (!commit) this.message = "Position or size preview canceled.";
    this.render();
  }

  private adjustFromKeyboard(mode: GeometryHandle, event: KeyboardEvent): void {
    const movement: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    };
    const direction = movement[event.key];
    if (!direction || !this.selected || this.comparing || this.saving || this.drag || this.geometryDrag) return;
    const step = event.shiftKey ? 24 : 8;
    const delta = this.geometryDelta(mode, direction[0] * step, direction[1] * step);
    if (delta) this.recordGeometry(this.selected, delta);
    event.preventDefault();
    this.render();
  }

  private recordGeometry(node: HTMLElement, delta: GeometryDelta): void {
    if (this.draft.length >= MAX_LAYOUT_EDITS) {
      this.message = "This layout already has the maximum number of edits.";
      return;
    }
    const target = anchorFor(node);
    if (!target) {
      this.message = "AltView could not identify this element for future visits.";
      return;
    }
    const edit: LayoutEdit = { kind: "geometry", target, delta };
    const applied = this.tryEdit(edit);
    if (!applied) {
      this.message = "That position or size does not fit in the available space.";
      return;
    }
    this.recordEdit(applied);
    this.revision++;
    this.picking = true;
    const change = delta.width || delta.height ? "Size changed." : "Position changed.";
    this.message = change + " Click another element to continue.";
  }

  private async save(): Promise<void> {
    if (this.saving || !this.active || this.comparing || !this.canSave() || this.proposal) return;
    const layout = readLayout({ version: 1, name: this.element<HTMLInputElement>(".save .name").value, edits: this.draft });
    if (!layout) return;
    this.clearApplied();
    layout.structure = pageStructure(layout.edits);
    if (this.applyView() !== this.draft.length) {
      this.message = "Some edited elements changed. Undo those edits before saving.";
      this.render();
      return;
    }
    this.saving = true;
    const url = location.href;
    try {
      const appliesTo = this.appliesTo();
      const result = await chrome.runtime.sendMessage({
        type: "ALTVIEW_AUTHORING_SAVE", url: this.lastUrl, layout, expected: this.baseSaved, appliesTo,
        ...(this.editing ? { id: this.editing.id } : {}),
      }) as { ok?: boolean; reason?: string; id?: string } | undefined;
      if (url !== location.href) return;
      if (!result?.ok || !result.id) {
        this.message = result?.reason ?? "Could not save the layout.";
        return;
      }
      // Show the saved layout right away; the storage change then confirms it.
      const domain = normalizeSiteDomain(location.hostname);
      const site = layoutSiteUrl(this.lastUrl);
      if (domain && site && this.key) {
        const saved: LayoutEntry = {
          id: result.id, layout, url: site.href, domain, appliesTo, enabled: true, savedAt: Date.now(), pageKey: this.key,
          ...(this.editing?.legacyKey ? { legacyKey: this.editing.legacyKey } : {}),
        };
        this.entries = [...this.entries.filter((entry) => entry.id !== saved.id), saved];
        this.view = { choice: "custom", paused: false, layout: saved.id };
      }
      this.editing = null;
      this.cancel();
    } catch {
      this.message = "Could not save the layout. Your draft is still open.";
    } finally {
      this.saving = false;
      this.render();
    }
  }
}

if (window.top === window && authoringUrl(location.href) &&
    !document.getElementById(EDITOR_HOST)) {
  new LayoutEditor();
}
