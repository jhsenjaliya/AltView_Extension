import { setLayoutEditorActive } from "./layout-editor-state";
import { isSavedLayoutKey, listSavedLayouts, PAGE_VIEW_SUFFIX, pageLayoutStorageKeys, resolveSavedPage } from "../shared/saved-layouts";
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
  type SavedLayout,
} from "../shared/layout-authoring";
import { isAlternateSiteViewEnabled } from "../shared/domain-settings";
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
  button { background:light-dark(#fff,#39313b); color:inherit; border:1px solid light-dark(#d9cec9,#655761);
    border-radius:7px; padding:5px 8px; font:inherit; }
  button:hover:not(:disabled) { background:light-dark(#f6e8df,#51404c); }
  button:disabled { opacity:.5; }
  button[aria-pressed=true] { background:light-dark(#f8e4da,#573b44); border-color:light-dark(#ad5e4d,#d69483); }
  .primary { background:light-dark(#883f32,#ffbaaa); color:light-dark(#fff,#2a1714); border-color:transparent; }
  .meta { margin:5px 3px 0; color:light-dark(#685d66,#d8c7d0); overflow-wrap:anywhere; }
  .outline, .changed, .hover, .destination, .ghost { position:fixed; box-sizing:border-box; pointer-events:none; z-index:2147483646; }
  .outline { border:2px dashed #3a9a79; border-radius:4px; }
  .changed { border:2px solid light-dark(#17765a,#61c8a3); border-radius:4px; }
  .hover { border:1px dashed #3a9a79; border-radius:4px; }
  .destination { background:#268767; border-radius:6px; height:4px; }
  .ghost { display:grid; place-items:center; font:600 13px system-ui,sans-serif; background:#256851da; color:#fff; border-radius:8px; }
  .selection-controls { display:flex; gap:3px; border:0; padding:2px; border-radius:8px; }
  .handle, .position-handle { touch-action:none; cursor:grab; padding:5px 8px; }
  .resize-handle { touch-action:none; width:16px; height:16px; padding:0;
    border:2px solid #3a9a79; border-radius:4px; box-shadow:0 1px 4px #0004; }
  .resize-handle[data-edge=top], .resize-handle[data-edge=bottom] { cursor:ns-resize; }
  .resize-handle[data-edge=left], .resize-handle[data-edge=right] { cursor:ew-resize; }
  .resize-handle[data-edge=top-left], .resize-handle[data-edge=bottom-right] { cursor:nwse-resize; }
  .resize-handle[data-edge=top-right], .resize-handle[data-edge=bottom-left] { cursor:nesw-resize; }
  .resize-handle:hover { background:light-dark(#e3f2eb,#33564c); }
  .save { margin-top:6px; display:flex; align-items:center; gap:5px; flex-wrap:wrap; }
  input { font:inherit; color:inherit; width:12em; background:light-dark(#fff,#39313b); border:1px solid #8d7c87;
    border-radius:6px; padding:5px; }
  [hidden] { display:none !important; }
</style>
<div class="outline" hidden></div><div class="hover" hidden></div><div class="destination" hidden></div><div class="ghost" hidden></div>
<div class="selection-controls" hidden role="group" aria-label="Adjust selected element">
  <button type="button" class="handle" hidden aria-label="Drag selected element" title="Reorder among siblings">⠿ Reorder</button>
  <button type="button" class="position-handle" hidden aria-label="Move selected element into whitespace"
    title="Drag into free space, or use arrow keys">✥ Position</button>
  <button type="button" class="reset-block" data-action="reset-block" hidden aria-label="Reset selected block"
    title="Reset this block’s edits">Reset</button>
</div>
${RESIZE_HANDLES.map(({ edge }) => `<button type="button" class="resize-handle" data-edge="${edge}" hidden
  aria-label="${edge === "bottom-right" ? "Resize selected element" : "Resize from " + edge.replace("-", " ")}"
  title="Resize from ${edge.replace("-", " ")}. Drag or use arrow keys."></button>`).join("")}
<section class="bar" aria-label="Create AltView" hidden>
  <div class="actions">
    <button type="button" class="exit" data-action="exit" aria-label="Exit Create AltView"
      title="Exit and discard unsaved edits"><span aria-hidden="true">×</span> AltView</button>
    <button type="button" data-action="rearrange" aria-pressed="true">Rearrange</button>
    <button type="button" data-action="enhance" aria-pressed="false">Enhance</button>
    <button type="button" data-action="pick" aria-pressed="true">Pick element</button>
    <button type="button" data-action="parent">Select parent</button>
    <button type="button" data-action="main" hidden>Select main section</button>
    <button type="button" data-action="up">Move earlier</button>
    <button type="button" data-action="down">Move later</button>
    <button type="button" data-action="undo">Undo</button>
    <button type="button" data-action="original" aria-pressed="false">Show original</button>
    <button type="button" class="primary" data-action="finish">Finish</button>
  </div>
  <p class="meta" role="status"></p>
  <form class="save" hidden>
    <label>Layout name <input maxlength="60" required value="My layout"></label>
    <button type="submit" class="primary">Save and use</button>
  </form>
</section>
`;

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
  private candidates: SavedLayout[] = [];
  private inherited: SavedLayout | null = null;
  private saved: SavedLayout | null = null;
  private baseSaved: SavedLayout | null = null;
  private original = false;
  private active = false;
  private mode: EditorStatus["mode"] = "rearrange";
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
        const edits = this.active ? this.draft : (this.saved ?? this.inherited)?.edits;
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
    this.saved = null;
    this.candidates = [];
    this.inherited = null;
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
    const keys = this.key ? pageLayoutStorageKeys(this.key, this.legacyKey) : [];
    const changed = area === "local" && keys.some((key) => changes[key] && !key.endsWith(":site"));
    if (changed && !this.active && this.key && changes[this.key + PAGE_VIEW_SUFFIX]) this.clearApplied();
    const libraryChanged = area === "local" && !this.saved && Object.keys(changes).some(key =>
      isSavedLayoutKey(key.replace(/:(view|original|site)$/, "")));
    if (changed || libraryChanged || (area === "sync" && changes[STORAGE_KEYS.USER_PREFERENCES])) void this.loadScope();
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
    const legacy = this.legacyKey;
    const keys = pageLayoutStorageKeys(key, legacy);
    const [prefs, values] = await Promise.all([getUserPreferences(), chrome.storage.local.get(keys)]);
    if (generation !== this.scopeLoad || location.href !== href) return;
    // The per-site "AltView" switch also governs saved layouts; with it off the page stays original.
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
    const page = resolveSavedPage(values, key, legacy);
    let candidates: SavedLayout[] = [];
    if (!page.layout && !page.view && page.customEnabled && !Object.hasOwn(values, key)) {
      const storage = chrome.storage.local;
      const entries = storage.getKeys
        ? await storage.get((await storage.getKeys()).filter(name => isSavedLayoutKey(name.replace(/:(view|original|site)$/, ""))))
        : await storage.get(null);
      if (generation !== this.scopeLoad || location.href !== href) return;
      candidates = listSavedLayouts(entries)
        .filter(entry => entry.enabled && new URL(entry.url).origin === location.origin &&
          entry.layout.structure && entry.layout.edits.length)
        .map(entry => entry.layout);
    }
    this.candidates = candidates;
    this.saved = page.layout;
    this.original = !page.customEnabled;
    if (!this.active) this.replaySaved(generation, 0);
    this.render();
  }

  private replaySaved(generation: number, attempt: number): void {
    if (generation !== this.scopeLoad || this.active || location.href !== this.lastUrl) return;
    const expected = this.original ? 0 : this.saved?.edits.length ?? 0;
    const applied = this.applyView();
    // Reddit can hydrate its post list after the content script starts.
    if ((applied < expected || (this.candidates.length && !applied)) && attempt < 3) {
      this.replayTimer = window.setTimeout(() => this.replaySaved(generation, attempt + 1), 350 * (attempt + 1));
    }
  }

  private status(): EditorStatus {
    return {
      active: this.active,
      mode: this.mode,
      selection: elementDescription(this.selected && isPageElement(this.selected) ? this.selected : null),
      revision: this.revision,
      saved: (this.saved ?? this.inherited)?.name ?? null,
      original: this.original,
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
          reply({ ok: false, reason: "The URL changed. Try Create AltView again on the new page." });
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
        if (!this.active) this.begin();
        reply({ ok: true, state: this.status() });
      }).catch(() => reply({ ok: false, reason: "Could not open creation mode." }));
      return true;
    }
    if (!this.active) {
      reply({ ok: false, reason: "Open Create AltView first." });
      return false;
    }
    if (data.command === "enhance") {
      this.changeMode("enhance");
      reply({ ok: true, state: this.status() });
    }
    if (data.command === "preview") {
      if (data.session !== this.session || data.revision !== this.revision || this.mode !== "enhance" ||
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

  private begin(): void {
    this.session = crypto.randomUUID();
    this.revision++;
    this.active = true;
    this.baseSaved = this.saved;
    this.mode = "rearrange";
    this.draft = (this.saved ?? this.inherited)?.edits.slice() ?? [];
    this.clearApplied();
    setLayoutEditorActive(true);
    this.picking = true;
    this.message = "";
    this.element<HTMLInputElement>(".save input").value = (this.saved ?? this.inherited)?.name ?? "My layout";
    this.applyView();
    this.render();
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
    if (!this.enabled || this.comparing || !pageTarget()) return 0;
    if (!this.active) this.inherited = null;
    if (!this.active && !this.original && !this.saved && this.candidates.length) {
      for (const layout of this.candidates) {
        if (layout.structure !== pageStructure(layout.edits)) continue;
        for (const edit of layout.edits) {
          const applied = this.tryEdit(edit);
          if (!applied) break;
          this.retain(applied);
        }
        if (this.retained.length === layout.edits.length) {
          this.inherited = layout;
          return this.retained.length;
        }
        this.clearApplied();
      }
      return 0;
    }
    const edits = this.active ? this.draft : this.original ? [] : this.saved?.edits ?? [];
    for (const edit of edits) {
      const applied = this.tryEdit(edit);
      if (applied) this.retain(applied);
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
    if (!this.active || edit.kind === "enhance" || this.changed.has(node)) return;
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

  private canFinish(): boolean {
    return !!this.draft.length || !!this.baseSaved?.edits.length && !!this.undoHistory.length;
  }

  private clearProposal(): void {
    this.proposal?.ledger.restore();
    this.proposal = null;
  }

  private changeMode(mode: EditorStatus["mode"]): void {
    if (this.mode !== mode) {
      this.clearProposal();
      this.mode = mode;
      if (this.selected) {
        const picked = this.pickedElement ?? this.selected;
        this.selected = mode === "rearrange" ? adjustableBlock(picked) : picked;
        this.picking = !this.selected || this.picking;
      }
      this.hover = this.hoverSource = null;
      this.revision++;
      this.message = mode === "enhance" ? "Describe an enhancement in the Configuration Center." : "";
    }
    this.render();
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
    this.message = "Enhancement kept in the draft.";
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
    this.selected = this.mode === "rearrange" ? adjustableBlock(node) : node;
    this.picking = !this.selected;
    this.hover = this.hoverSource = null;
    this.revision++;
    this.message = this.selected ? "" : "Pick a block with visible space to resize.";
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
    this.hover = this.mode === "rearrange" && node ? adjustableBlock(node) : node;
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
      this.mode === "rearrange" && rect.y + rect.height > 0 && rect.y < innerHeight;
    const geometry = visible && !!node && (this.geometryDrag !== null ||
      !!measured && canAdjustGeometry(node) && !!anchorFor(node));
    reorder.hidden = !visible || !node || movablePeers(node).length === 0;
    position.hidden = !geometry;
    reset.hidden = !visible || !node || !this.changed.has(node);
    reset.disabled = this.saving || this.geometryDrag !== null;
    handles.hidden = reorder.hidden && position.hidden && reset.hidden;
    if (rect && !handles.hidden) {
      handles.style.top = Math.max(4, rect.y - handles.offsetHeight - 2) + "px";
      handles.style.left = Math.max(4, Math.min(innerWidth - handles.offsetWidth - 4,
        rect.x + rect.width - handles.offsetWidth)) + "px";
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

  private render(): void {
    this.element(".bar").hidden = !this.active;
    if (this.active) {
      const button = (name: string) => this.element<HTMLButtonElement>('[data-action="' + name + '"]');
      const peerCount = this.mode === "rearrange" && this.selected ? movablePeers(this.selected).length : 0;
      button("up").disabled = button("down").disabled = this.comparing || !peerCount || this.saving;
      button("parent").disabled = !this.selected || !pageParent(this.selected) || this.comparing || this.saving;
      button("main").hidden = this.mode !== "rearrange" || this.comparing || !this.mainSectionForSelection();
      button("main").disabled = this.saving;
      button("undo").disabled = (!this.draft.length && !this.undoHistory.length) || this.saving;
      button("finish").disabled = !this.canFinish() || this.comparing || !!this.proposal || this.saving;
      button("exit").disabled = this.saving;
      button("pick").disabled = this.comparing || this.saving;
      for (const name of ["rearrange", "enhance"]) button(name).setAttribute("aria-pressed", String(this.mode === name));
      button("pick").setAttribute("aria-pressed", String(this.picking));
      button("original").setAttribute("aria-pressed", String(this.comparing));
      button("original").textContent = this.comparing ? "Show draft" : "Show original";
      const selected = elementDescription(this.selected);
      this.element(".meta").textContent = this.message || (this.comparing ? "Showing the original page." :
        this.picking && !selected ? "Click an element on the page. Press Escape to stop picking." :
          selected ? selected + (this.mode === "rearrange"
            ? " selected. Use Position to move it, or drag any edge or corner."
            : " selected.") :
            "Pick an element or open Enhance in the Configuration Center.");
    }
    this.drawSelection();
  }

  private action(event: Event): void {
    if (this.saving) return;
    const action = (event.target as HTMLElement).closest<HTMLButtonElement>("button")?.dataset.action;
    if (!action) return;
    this.message = "";
    switch (action) {
      case "rearrange": this.changeMode(action); break;
      case "enhance":
        this.changeMode("enhance");
        void chrome.runtime.sendMessage({ type: "ALTVIEW_AUTHORING_OPEN_PANEL" }).catch(() => {});
        break;
      case "pick":
        if (this.picking && !this.selected) {
          this.picking = false;
          this.hover = this.hoverSource = null;
        } else this.startPicking();
        break;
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
      case "finish": this.element(".save").hidden = false; this.element("input").focus(); break;
      case "exit": this.cancel(); break;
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
    if (!this.active || this.saving || this.comparing || this.mode !== "rearrange" ||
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
    if (this.saving || !this.active || this.comparing || !this.canFinish() || this.proposal) return;
    const layout = readLayout({ version: 1, name: this.element<HTMLInputElement>(".save input").value, edits: this.draft });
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
      const result = await chrome.runtime.sendMessage({
        type: "ALTVIEW_AUTHORING_SAVE", url: this.lastUrl, layout, expected: this.baseSaved,
      }) as { ok?: boolean; reason?: string } | undefined;
      if (url !== location.href) return;
      if (!result?.ok) {
        this.message = result?.reason ?? "Could not save the layout.";
        return;
      }
      this.saved = layout;
      this.original = false;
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
