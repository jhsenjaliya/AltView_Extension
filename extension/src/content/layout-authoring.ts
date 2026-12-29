import { setLayoutEditorActive } from "./layout-editor-state";
import { aiEditsToLayoutEdits, readAiEdits } from "../shared/layout-ai-edits";
import { isLayoutId, layoutSiteUrl, PAGE_VIEW_SUFFIX, readPageView, type PageView } from "../shared/saved-layouts";
import { sendTelemetryUsage } from "../shared/telemetry";
import {
  APPLIES_TO, chooseLayout, isDeletedPage, listLayoutEntries, MAX_DESCRIPTION_LENGTH, MIGRATION_KEY, MIGRATION_VERSION,
  pageContext, readDescription, readMigrationMarker, readSiteIndex, siteIndexKey, type AppliesTo, type LayoutEntry,
} from "../shared/layout-store";
import { compileLayoutEarlyCss, EARLY_STYLE_ID, isEditFullyCoveredByEarlyCss } from "../shared/early-css";
import {
  MAX_FILTER_WORDS,
  MAX_FILTER_WORD_LENGTH,
  MAX_GEOMETRY_DELTA,
  MAX_LAYOUT_EDITS,
  MAX_REPLACED_TEXT,
  legacyRedditLayoutKey,
  pageLayoutKey,
  readEnhancement,
  readGeometryDelta,
  readKeywords,
  readLayout,
  readReplacementText,
  type GridColumns,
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
import { describeEdit } from "../shared/edit-description";
import { pageKindLabel, pageMatch, samePageKind } from "../shared/page-kind";
import { isAlternateSiteViewEnabled, normalizeSiteDomain } from "../shared/domain-settings";
import { shapeKey } from "../shared/heal-store";
import { getUserPreferences, STORAGE_KEYS } from "../shared/storage";
import type { Rect } from "../shared/types";
import { TransactionLedger } from "./adapters/transaction-ledger";
import { captureLayoutFingerprints } from "./fingerprint-capture";
import { appliedAnchorIds, HealRuntime, substituteAnchors, type BrokenElement } from "./heal-runtime";
import { chooseCandidate } from "./repair-model";
import {
  adjustableBlock, anchorFor, applyEdit, canAdjustGeometry, canGrid, canPin, canRelocate, captureEarlySelectors,
  describeBlock, EDITOR_HOST, elementDescription, insertionIndex, invalidateAnchorCache, isPageElement, isPlainText,
  listItems, movablePeers, pageParent, pageStructure, pageChildren, pageTarget, plainTextOf, relocationTargets,
  resolveAnchor, withAnchorCache, type AnchorCacheStats,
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
  .bar { bottom:18px; left:50%; transform:translateX(-50%); width:fit-content;
    max-width:min(760px,calc(100vw - 26px)); padding:10px 12px; box-sizing:border-box; }
  .actions { display:flex; align-items:center; gap:6px; flex-wrap:wrap; transition:opacity .15s ease; }
  .exit { font-weight:650; }
  .exit span { font-size:16px; line-height:1; margin-right:3px; }
  button, select { background:light-dark(#fff,#39313b); color:inherit; border:1px solid light-dark(#d9cec9,#655761);
    border-radius:7px; padding:5px 9px; font:inherit; cursor:pointer; }
  button:hover:not(:disabled) { background:light-dark(#f6e8df,#51404c); }
  button:disabled, select:disabled, input:disabled { opacity:.5; cursor:default; }
  button[aria-pressed=true] { background:light-dark(#f8e4da,#573b44); border-color:light-dark(#ad5e4d,#d69483); }
  .primary { background:light-dark(#883f32,#ffbaaa); color:light-dark(#fff,#2a1714); border-color:transparent; font-weight:600; }
  .primary:hover:not(:disabled) { background:light-dark(#723328,#f3aa99); }
  .field { display:inline-flex; align-items:center; gap:5px; }
  .add { position:relative; }
  .menu { position:absolute; bottom:calc(100% + 8px); left:0; z-index:1; display:grid; gap:4px; width:max-content;
    max-width:min(320px,calc(100vw - 32px)); padding:8px; background:light-dark(#fffaf7,#2f2832);
    border:1px solid light-dark(#ddcfc8,#62545e); border-radius:10px; box-shadow:0 6px 25px #0003; }
  .menu p { margin:0 0 2px; color:light-dark(#685d66,#d8c7d0); }
  .note-form { display:flex; gap:5px; flex-wrap:wrap; align-items:center; }
  .note-form input { width:15em; }
  .meta-row { display:flex; align-items:center; gap:7px; margin:7px 2px 0; min-height:18px; }
  .meta { margin:0; color:light-dark(#685d66,#d8c7d0); overflow-wrap:anywhere; }
  .spinner { width:14px; height:14px; flex:0 0 auto; box-sizing:border-box; border-radius:50%;
    border:2px solid light-dark(#d9c7be,#6c5c69); border-top-color:light-dark(#883f32,#ffbaaa);
    animation:altview-spin .75s linear infinite; }
  @keyframes altview-spin { to { transform:rotate(360deg); } }
  @media (prefers-reduced-motion:reduce) { .spinner { animation-duration:2s; } }
  .bar[data-saving="true"] .actions, .bar[data-saving="true"] .save { opacity:.42; pointer-events:none; }
  .bar[data-saving="true"] .meta-row { padding:6px 10px; border-radius:8px;
    background:light-dark(#f4e8e1,#3d3240); }
  .bar[data-saving="true"] .meta { color:light-dark(#2a272e,#f7edf0); font-weight:600; }
  .outline, .changed, .hover, .destination, .ghost { position:fixed; box-sizing:border-box; pointer-events:none; z-index:2147483646; }
  .outline { border:2px dashed #3a9a79; border-radius:4px; }
  .changed { border:2px solid light-dark(#17765a,#61c8a3); border-radius:4px; }
  .hover { border:1px dashed #3a9a79; border-radius:4px; }
  .destination { background:#268767; border-radius:6px; height:4px; }
  .ghost { display:grid; place-items:center; font:600 13px system-ui,sans-serif; background:#256851da; color:#fff; border-radius:8px; }
  .selection-controls { display:flex; flex-wrap:wrap; align-items:center; gap:3px; padding:3px; border-radius:10px;
    max-width:calc(100vw - 8px); width:max-content; }
  .selection-controls button, .selection-controls select { padding:3px 7px; }
  .tools-menu { bottom:auto; top:calc(100% + 6px); left:auto; right:0; display:flex; flex-wrap:wrap; gap:4px;
    width:min(300px,calc(100vw - 32px)); }
  .tools-menu.up { top:auto; bottom:calc(100% + 6px); }
  .tools-menu p { flex-basis:100%; }
  [data-action=more-tools] { font-weight:700; min-width:2.2em; }
  .handle, .position-handle { touch-action:none; cursor:grab; padding:5px 8px; }
  .resize-handle { touch-action:none; width:16px; height:16px; padding:0;
    border:2px solid #3a9a79; border-radius:4px; box-shadow:0 1px 4px #0004; }
  .resize-handle[data-edge=top], .resize-handle[data-edge=bottom] { cursor:ns-resize; }
  .resize-handle[data-edge=left], .resize-handle[data-edge=right] { cursor:ew-resize; }
  .resize-handle[data-edge=top-left], .resize-handle[data-edge=bottom-right] { cursor:nwse-resize; }
  .resize-handle[data-edge=top-right], .resize-handle[data-edge=bottom-left] { cursor:nesw-resize; }
  .resize-handle:hover { background:light-dark(#e3f2eb,#33564c); }
  .save { margin-top:9px; padding-top:9px; border-top:1px solid light-dark(#e7dad3,#4b3f4b);
    display:grid; gap:9px; transition:opacity .15s ease; }
  .save-fields { display:grid; grid-template-columns:minmax(10rem,1fr) minmax(13rem,1.45fr); gap:8px 12px; }
  @media (max-width:540px) { .save-fields { grid-template-columns:1fr; } }
  .save-fields label { display:grid; gap:3px; font-size:12px; color:light-dark(#5f545d,#d8c7d0); }
  .save-fields input { width:100%; box-sizing:border-box; font-size:13px; color:light-dark(#2a272e,#f7edf0); padding:6px 8px; }
  .applies { display:flex; align-items:center; gap:6px 14px; flex-wrap:wrap; margin:0; padding:0; border:0; }
  .applies legend { float:left; padding:0 6px 0 0; font-size:12px; color:light-dark(#5f545d,#d8c7d0); }
  .applies label { display:inline-flex; align-items:center; gap:5px; cursor:pointer; }
  .applies input { width:auto; margin:0; }
  .save-actions { display:flex; align-items:center; justify-content:flex-end; gap:6px; }
  .save-actions button { min-width:70px; }
  input { font:inherit; color:inherit; width:12em; background:light-dark(#fff,#39313b); border:1px solid #8d7c87;
    border-radius:6px; padding:5px; }
  .drop { position:fixed; box-sizing:border-box; pointer-events:none; z-index:2147483646; border:2px dashed #3a9a79;
    background:#3a9a7914; border-radius:6px; }
  .drop[data-active] { border-style:solid; background:#3a9a7936; }
  .tool-form { flex-basis:100%; display:flex; flex-wrap:wrap; align-items:center; gap:5px; padding:3px 4px 4px; }
  .tool-form input[type=text] { width:16em; max-width:100%; }
  .tool-form label { display:inline-flex; align-items:center; gap:4px; }
  .tool-form input[type=radio] { width:auto; margin:0; }
  .tool-form .hint { flex-basis:100%; margin:0; color:light-dark(#685d66,#d8c7d0); }
  .hidden-items { list-style:none; margin:0; padding:0; display:grid; gap:4px; max-height:40vh; overflow:auto; }
  .hidden-items li { display:flex; align-items:center; gap:8px; justify-content:space-between; }
  .hidden-items .what { overflow-wrap:anywhere; }
  .hidden-items .how { color:light-dark(#685d66,#d8c7d0); }
  [hidden] { display:none !important; }
</style>
<div class="outline" hidden></div><div class="hover" hidden></div><div class="destination" hidden></div><div class="ghost" hidden></div>
<div class="selection-controls" hidden role="group" aria-label="Adjust selected element">
  <button type="button" data-action="hide" title="Hide this element on the page">Hide</button>
  <button type="button" data-action="collapse" title="Replace with a Show button">Collapse</button>
  <button type="button" data-action="relocate" class="relocate"
    title="Drag into another column, or click and then click where it should go">Move to…</button>
  <button type="button" class="reset-block" data-action="reset-block" hidden aria-label="Reset selected block"
    title="Reset this block’s edits">Reset</button>
  <span class="add more-tools">
    <button type="button" data-action="more-tools" aria-haspopup="true" aria-expanded="false"
      aria-label="More actions for the selection" title="More actions">⋯</button>
    <div class="menu tools-menu" role="group" aria-label="More actions for the selection" hidden>
      <p class="drag-tip" hidden>Tip: drag the selected block to move it freely.</p>
      <button type="button" class="handle" hidden aria-label="Drag selected element" title="Reorder among siblings">⠿ Reorder</button>
      <button type="button" class="position-handle" hidden aria-label="Move selected element into whitespace"
        title="Drag into free space, or use arrow keys">✥ Position</button>
      <button type="button" data-action="up">Move earlier</button>
      <button type="button" data-action="down">Move later</button>
      <select data-control="pin" aria-label="Pin to side" title="Keep this beside the page while you scroll">
        <option value="">Pin: off</option><option value="left">Pin to left side</option><option value="right">Pin to right side</option>
      </select>
      <select data-control="grid" aria-label="Show as grid" title="Show this list in columns">
        <option value="">Grid: off</option><option value="2">Grid: 2 columns</option><option value="3">Grid: 3 columns</option>
        <option value="auto">Grid: auto columns</option>
      </select>
      <button type="button" data-action="filter" title="Hide or dim list items that mention a word">Hide items…</button>
      <button type="button" data-action="text" title="Change the words in this element">Edit text</button>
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
    </div>
  </span>
  <form class="tool-form filter-form" hidden aria-label="Word filter">
    <label>Hide items containing <input type="text" class="words" placeholder="for example: sponsored, ad" autocomplete="off"></label>
    <label><input type="radio" name="filter-mode" value="hide" checked> Hide</label>
    <label><input type="radio" name="filter-mode" value="dim"> Dim</label>
    <button type="submit" class="primary">Apply</button>
    <button type="button" data-action="filter-remove">Remove filter</button>
    <p class="hint">Separate words with commas, up to ${MAX_FILTER_WORDS} words. Capital letters don’t matter. Only you see this.</p>
  </form>
  <form class="tool-form text-form" hidden aria-label="Replace text">
    <label>New text <input type="text" class="new-text" maxlength="${MAX_REPLACED_TEXT}" autocomplete="off"></label>
    <button type="submit" class="primary">Replace</button>
    <button type="button" data-action="text-remove">Restore original</button>
    <p class="hint">Only you see this change; the site itself is not edited.</p>
  </form>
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
      <div class="menu add-menu" role="group" aria-label="Add to the page" hidden>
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
    <span class="add">
      <button type="button" data-action="hidden-list" aria-haspopup="true" aria-expanded="false" hidden>Hidden on this page</button>
      <div class="menu hidden-menu" role="group" aria-label="Hidden on this page" hidden>
        <p>Things you hid, collapsed, filtered or reworded here.</p>
        <ul class="hidden-items"></ul>
      </div>
    </span>
    <span class="add edit-list" data-advanced hidden>
      <button type="button" data-action="edit-list" aria-haspopup="true" aria-expanded="false">All edits</button>
      <div class="menu edit-menu" role="group" aria-label="All edits in this layout" hidden>
        <p>Every change in this layout, in order.</p>
        <ul class="hidden-items edit-items"></ul>
      </div>
    </span>
    <button type="button" data-action="ask" title="Describe a change and preview it with on-device AI">Ask AI</button>
    <button type="button" data-action="undo">Undo</button>
    <button type="button" data-action="original" aria-pressed="false">Show original</button>
    <button type="button" class="primary" data-action="save">Save</button>
    <button type="button" class="exit" data-action="exit" aria-label="Exit layout editor"
      title="Exit and discard unsaved edits"><span aria-hidden="true">×</span> Exit</button>
  </div>
  <div class="meta-row">
    <span class="spinner" aria-hidden="true" hidden></span>
    <p class="meta" role="status"></p>
  </div>
  <form class="save" hidden>
    <div class="save-fields">
      <label>Layout name <input class="name" maxlength="60" required value="My layout"></label>
      <label class="describe">Description <input class="description" maxlength="${MAX_DESCRIPTION_LENGTH}"
        placeholder="Optional: what is this layout for?" autocomplete="off"></label>
    </div>
    <fieldset class="applies"><legend>Applies to</legend>
      <label><input type="radio" name="applies" value="page" checked> This page only</label>
      <label><input type="radio" name="applies" value="similar"> <span data-label="similar">Pages like this</span></label>
      <label><input type="radio" name="applies" value="site"> <span data-label="site">All of this site</span></label>
    </fieldset>
    <div class="save-actions">
      <button type="button" data-action="cancel-save">Cancel</button>
      <button type="submit" class="primary">Save</button>
    </div>
  </form>
</section>
`;

const RELOCATE_HELP = "Drag to a highlighted column, or click one. Press Escape to cancel.";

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

interface Relocation {
  source: HTMLElement;
  /** The pointer of an ongoing drag; null once the user is choosing a destination by clicking. */
  pointer: number | null;
  startX: number;
  startY: number;
  moved: boolean;
  targets: { element: HTMLElement; outline: HTMLElement }[];
  target: HTMLElement | null;
  index: number;
}

interface AppliedEdit {
  edit: LayoutEdit;
  node: HTMLElement;
  ledger: TransactionLedger;
}

interface ApplyMetrics {
  mode: "apply" | "retry" | "idle" | "editor";
  attempt: number;
  layoutId: string | null;
  selectMs: number;
  checkMs: number;
  editsMs: number;
  totalMs: number;
  editsTotal: number;
  editsApplied: number;
  incomplete: boolean;
  anchors: AnchorCacheStats;
}

const STRUCTURAL_EDITS = new Set<LayoutEdit["kind"]>(["move", "relocate", "text", "enhance"]);
const SLOW_APPLY_LOG_MS = 50;
const SPA_SWAP_ATTRS = ["pagetype", "routename", "correlation-id", "serverrenderid"];
const SPA_SWAP_TIMEOUT_MS = 1800;

function shredditPageState(app: Element): string {
  return SPA_SWAP_ATTRS.map((attr) => app.getAttribute(attr) ?? "").join("|");
}

function samePathAndSearch(a: string, b: string): boolean {
  try {
    const first = new URL(a);
    const second = new URL(b);
    return first.origin === second.origin && first.pathname === second.pathname && first.search === second.search;
  } catch {
    return false;
  }
}

function stripHealFields(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  const layout = record.layout;
  if (!layout || typeof layout !== "object") return value;
  const { fingerprints: _fp, baseline: _bl, earlySelectors: _es, ...restLayout } = layout as Record<string, unknown>;
  return { ...record, layout: restLayout };
}

/** True when a storage update only added fingerprints, baseline, or earlySelectors to an existing layout record. */
function isBackfillOnlyChange(change: chrome.storage.StorageChange): boolean {
  if (!change.oldValue || !change.newValue) return false;
  const oldLayout = (change.oldValue as Record<string, unknown>).layout as Record<string, unknown> | undefined;
  const newLayout = (change.newValue as Record<string, unknown>).layout as Record<string, unknown> | undefined;
  if (!oldLayout || !newLayout) return false;
  const addedFp = !oldLayout.fingerprints && Boolean(newLayout.fingerprints);
  const addedSel = !oldLayout.earlySelectors && Boolean(newLayout.earlySelectors);
  if (!addedFp && !addedSel) return false;
  return JSON.stringify(stripHealFields(change.oldValue)) === JSON.stringify(stripHealFields(change.newValue));
}

function getEarlyStyle(): HTMLStyleElement | null {
  return document.getElementById(EARLY_STYLE_ID) as HTMLStyleElement | null;
}

function removeEarlyStyle(): void {
  getEarlyStyle()?.remove();
}

function setEarlyStyle(id: string, css: string): void {
  const existing = getEarlyStyle();
  if (existing) {
    if (existing.dataset.altviewEarly !== id) existing.dataset.altviewEarly = id;
    if (existing.textContent !== css) existing.textContent = css;
    if (existing.sheet) existing.sheet.disabled = false;
    return;
  }
  const style = document.createElement("style");
  style.id = EARLY_STYLE_ID;
  style.dataset.altviewEarly = id;
  style.textContent = css;
  (document.head ?? document.documentElement).append(style);
}

function recordPerfMeasure(name: string, startMs: number, detail: Record<string, unknown>): void {
  try {
    if (typeof performance?.measure === "function") {
      performance.measure(name, { start: startMs, end: performance.now(), detail });
    }
  } catch {
    // Older or mocked Performance implementations may not support detail options.
  }
}

class LayoutEditor {
  private readonly host = document.createElement("div");
  private readonly root = this.host.attachShadow({ mode: "open" });
  private readonly ui = new AbortController();
  /**
   * The editor's shadow root is open (tests and assistive tools reach in), so a page script could
   * dispatch clicks or submits at it. Actions therefore need a real user input: a click or key the
   * browser itself produced, inside the editor, shortly before a submit.
   */
  private lastUserInput = -Infinity;
  private key: string | null = null;
  private legacyKey: string | null = null;
  private lastUrl = location.href;
  /** Every layout saved for this website, and what this page chose among them. */
  private entries: LayoutEntry[] = [];
  private view: PageView | null = null;
  /** The layout currently shown on the page, and whether it may still be waiting for the page to load. */
  private applied: LayoutEntry | null = null;
  private appliedEdits = new Set<LayoutEdit>();
  private appliedAnchors: ReadonlyMap<string, LayoutAnchor> | undefined = undefined;
  private incomplete = false;
  private similarIds = new Set<string>();
  /** Notices when the page a saved view was made for has changed, and steps the view aside. */
  private readonly heal = new HealRuntime(chrome.storage.local, Date.now, chrome.runtime.getManifest?.().version ?? "0");
  /** Saved views with fingerprints that the last applyView judged, by view id, with their page-shape key. */
  private healTargets = new Map<string, string>();
  /** Views the last applyView left off because an expected element was missing or changed. */
  private healSkipped = new Set<string>();
  /** The pass the idle check runs: applyView judges the clean page and records nothing until then. */
  private idlePass = false;
  private reportedUsageUrl = "";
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
  private activeScopeLoad: Promise<void> | null = null;
  private replayTimer = 0;
  private resizeTimer = 0;
  private pendingSpaObserver: MutationObserver | null = null;
  private pendingSpaTimer = 0;
  private selectionUiVisible = false;
  private readonly backfilledEarly = new Set<string>();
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
  private proposal: AppliedEdit[] = [];
  private reloc: Relocation | null = null;
  private deletedHere = false;
  private drag: Drag | null = null;
  private geometryDrag: GeometryDrag | null = null;
  private suppressDragClick = false;
  /** A press on the selected block that becomes a position drag once the pointer moves. */
  private press: { pointer: number; x: number; y: number } | null = null;
  private frame = 0;
  private hover: HTMLElement | null = null;
  private hoverSource: HTMLElement | null = null;
  private message = "";
  private saving = false;

  constructor() {
    this.heal.onHardDrift = (key, broken, taken) => void this.repairDrifted(key, broken, taken);
    this.host.id = EDITOR_HOST;
    this.root.innerHTML = MARKUP;
    document.documentElement.append(this.host);
    // The top layer sits outside the page's own filters, so a page theme never recolors the toolbar.
    this.host.setAttribute("popover", "manual");
    Object.assign(this.host.style, {
      position: "fixed", inset: "0 auto auto 0", width: "0", height: "0", margin: "0", padding: "0", border: "0",
      overflow: "visible", background: "transparent",
    });
    try {
      this.host.showPopover();
    } catch {
      // Browsers without popovers keep the toolbar in the page.
    }
    const { signal } = this.ui;
    for (const type of ["pointerdown", "click", "keydown"]) {
      this.root.addEventListener(type, (event) => { if (event.isTrusted) this.lastUserInput = performance.now(); }, { capture: true, signal });
    }
    this.root.addEventListener("click", (event) => this.action(event), { signal });
    this.element<HTMLFormElement>(".save").addEventListener("submit", (event) => {
      event.preventDefault();
      if (this.userInitiated(event)) void this.save();
    }, { signal });
    this.element<HTMLFormElement>(".note-form").addEventListener("submit", (event) => {
      event.preventDefault();
      if (this.userInitiated(event)) this.addNote();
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
    const relocate = this.element<HTMLButtonElement>('[data-action="relocate"]');
    relocate.addEventListener("pointerdown", (event) => this.startRelocate(event), { signal });
    relocate.addEventListener("pointermove", (event) => this.moveRelocate(event), { signal });
    relocate.addEventListener("pointerup", (event) => this.finishRelocate(event), { signal });
    relocate.addEventListener("lostpointercapture", (event) => {
      if (this.reloc?.pointer === event.pointerId) this.endRelocate();
    }, { signal });
    this.element<HTMLFormElement>(".filter-form").addEventListener("submit", (event) => {
      event.preventDefault();
      if (this.userInitiated(event)) this.submitFilter();
    }, { signal });
    this.element<HTMLFormElement>(".text-form").addEventListener("submit", (event) => {
      event.preventDefault();
      if (this.userInitiated(event)) this.submitText();
    }, { signal });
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
    window.addEventListener("pointerdown", (event) => this.pressSelected(event), { capture: true, signal });
    window.addEventListener("pointermove", (event) => {
      if (this.press) this.movePress(event);
      else if (this.geometryDrag?.handle === this.host && this.geometryDrag.pointer === event.pointerId) {
        cancelAnimationFrame(this.frame);
        this.frame = requestAnimationFrame(() => this.updateGeometryDrag(event.clientX, event.clientY));
      }
    }, { capture: true, signal });
    window.addEventListener("pointerup", (event) => {
      if (this.press?.pointer === event.pointerId) this.press = null;
      if (this.geometryDrag?.handle !== this.host || this.geometryDrag.pointer !== event.pointerId) return;
      this.updateGeometryDrag(event.clientX, event.clientY);
      this.endGeometryDrag(true);
    }, { capture: true, signal });
    window.addEventListener("pointercancel", (event) => {
      if (this.press?.pointer === event.pointerId) this.press = null;
    }, { capture: true, signal });
    window.addEventListener("dragstart", (event) => {
      if (this.press || this.geometryDrag?.handle === this.host) event.preventDefault();
    }, { capture: true, signal });
    this.host.addEventListener("lostpointercapture", (event) => {
      if (this.geometryDrag?.handle === this.host && this.geometryDrag.pointer === event.pointerId) this.endGeometryDrag(false);
    }, { signal });
    window.addEventListener("click", (event) => this.pick(event), { capture: true, signal });
    document.addEventListener("pointermove", (event) => this.hoverAt(event), { capture: true, signal });
    document.addEventListener("keydown", (event) => {
      if (!this.active || event.key !== "Escape") return;
      if (this.geometryDrag) this.endGeometryDrag(false);
      else if (this.drag) this.endDrag(false);
      else if (this.reloc) this.endRelocate();
      else if (this.root.querySelector(".menu:not([hidden])")) this.closeMenu();
      else if (!this.element(".filter-form").hidden || !this.element(".text-form").hidden) this.closeTools();
      else if (!this.element(".save").hidden) this.element(".save").hidden = true;
      else if (this.selected) this.startPicking();
      else if (this.picking) this.picking = false;
      else this.cancel();
      this.render();
      event.preventDefault();
    }, { capture: true, signal });
    window.addEventListener("scroll", (event) => {
      if (!this.active && !this.reloc && !this.drag && !this.geometryDrag && !this.selectionUiVisible) return;
      if (this.reloc) this.drawReloc();
      if (this.drag) this.endDrag(false);
      // Reallocating a clipped rail can cause an inner scroll event during a
      // preview. Only document scrolling changes the drag's viewport origin.
      if (this.geometryDrag && (event.target === document || event.target === window)) this.endGeometryDrag(false);
      this.drawSelection();
    }, { capture: true, passive: true, signal });
    window.addEventListener("resize", () => {
      if (this.active || this.reloc || this.drag || this.geometryDrag || this.selectionUiVisible) {
        this.endRelocate();
        if (this.drag) this.endDrag(false);
        if (this.geometryDrag) this.endGeometryDrag(false);
        this.drawSelection();
      }
      const edits = this.active ? this.draft : this.applied?.layout.edits;
      if (!edits?.some((edit) => edit.kind === "geometry")) return;
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        const current = this.active ? this.draft : this.applied?.layout.edits;
        if (!this.drag && !this.geometryDrag && current?.some((edit) => edit.kind === "geometry")) {
          this.applyView();
          this.render();
        }
      }, 140);
    }, { passive: true, signal });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) return;
      this.endDrag(false);
      this.endGeometryDrag(false);
    }, { signal });
    window.addEventListener("pagehide", (event) => {
      window.clearTimeout(this.replayTimer);
      window.clearTimeout(this.resizeTimer);
      this.clearPendingSpa();
      this.heal.abort();
      if (!event.persisted) this.cancel();
    }, { signal });
    window.addEventListener("pageshow", (event) => {
      // Only re-load on bfcache restore; on document_end loads pageshow fires after startup already ran.
      if (event.persisted) void this.loadScope();
    }, { signal });
    window.addEventListener("popstate", () => this.onRoute(), { signal });
    (window as Window & { navigation?: EventTarget }).navigation?.addEventListener("currententrychange", () => this.onRoute(), { signal });
    chrome.storage.onChanged.addListener(this.onStorage);
    chrome.runtime.onMessage.addListener(this.onMessage);
    void this.loadScope();
  }

  private element<T extends HTMLElement = HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }

  private clearPendingSpa(): void {
    this.pendingSpaObserver?.disconnect();
    this.pendingSpaObserver = null;
    window.clearTimeout(this.pendingSpaTimer);
    this.pendingSpaTimer = 0;
  }

  private waitForSpaSwap(app: Element, before: string, href: string): void {
    this.clearPendingSpa();
    const generation = ++this.scopeLoad;
    const finish = () => {
      this.clearPendingSpa();
      if (generation !== this.scopeLoad || location.href !== href) return;
      void this.loadScope();
    };
    const observer = new MutationObserver(() => {
      if (shredditPageState(app) !== before) finish();
    });
    observer.observe(app, { attributes: true, attributeFilter: SPA_SWAP_ATTRS });
    this.pendingSpaObserver = observer;
    this.pendingSpaTimer = window.setTimeout(finish, SPA_SWAP_TIMEOUT_MS);
  }

  private onRoute(): boolean {
    if (location.href === this.lastUrl) return false;
    const previousUrl = this.lastUrl;
    if (this.active && samePathAndSearch(previousUrl, location.href)) {
      this.lastUrl = location.href;
      return false;
    }
    this.lastUrl = location.href;
    window.clearTimeout(this.replayTimer);
    window.clearTimeout(this.resizeTimer);
    this.clearPendingSpa();
    this.heal.newPage();
    this.healTargets.clear();
    this.healSkipped.clear();
    this.active = false;
    this.entries = [];
    this.view = null;
    this.deletedHere = false;
    this.applied = null;
    this.editing = null;
    this.similarIds = new Set();
    this.original = false;
    this.resetDraft();
    const app = document.querySelector("shreddit-app");
    const keepEarlyForSpa = Boolean(app && !samePathAndSearch(previousUrl, this.lastUrl));
    this.clearApplied(keepEarlyForSpa);
    setLayoutEditorActive(false);
    this.key = this.legacyKey = null;
    this.render();
    // Reddit updates location.href before fetching and swapping <shreddit-app>'s page DOM.
    // Wait for <shreddit-app> to commit the new page so the destination layout never flashes on the old page.
    if (keepEarlyForSpa && app) {
      this.waitForSpaSwap(app, shredditPageState(app), this.lastUrl);
    } else {
      void this.loadScope();
    }
    return true;
  }

  private onStorage = (changes: { [key: string]: chrome.storage.StorageChange }, area: string): void => {
    const domain = normalizeSiteDomain(location.hostname);
    const relevant = area === "local" && Object.keys(changes).some((key) =>
      (isLayoutId(key) && !isBackfillOnlyChange(changes[key])) ||
      (domain && key === siteIndexKey(domain)) || (this.key && (key === this.key + PAGE_VIEW_SUFFIX || key === this.key)));
    if (relevant || (area === "sync" && changes[STORAGE_KEYS.USER_PREFERENCES])) {
      if (!this.pendingSpaObserver) void this.loadScope();
    }
  };

  /** Never rejects: the background worker or storage can be unreachable (for example after an extension reload). */
  private loadScope(): Promise<void> {
    const run = this.loadScopeUnsafe().catch(() => {
      // The next route, storage or pageshow event retries.
    });
    this.activeScopeLoad = run;
    return run.then(() => {
      if (this.activeScopeLoad && this.activeScopeLoad !== run) return this.activeScopeLoad;
    });
  }

  private async loadScopeUnsafe(): Promise<void> {
    const scopeStart = performance.now();
    let usedSwScope = false;
    const generation = ++this.scopeLoad;
    window.clearTimeout(this.replayTimer);
    const href = this.lastUrl;
    if (!authoringUrl(href)) return;
    const domain = normalizeSiteDomain(location.hostname);
    if (!domain) return;
    // Fetch prefs, site index, and migration marker together first. When migration is already
    // complete we compute the page key locally and skip waking the service worker for scope.
    const [prefs, siteLocal] = await Promise.all([
      getUserPreferences(),
      chrome.storage.local.get([siteIndexKey(domain), MIGRATION_KEY]),
    ]);
    if (generation !== this.scopeLoad || location.href !== href) return;
    let key = this.key;
    let pageLocal: Record<string, unknown> = {};
    if (!key) {
      const marker = readMigrationMarker(siteLocal[MIGRATION_KEY]);
      if (marker && marker.version >= MIGRATION_VERSION && typeof crypto?.subtle?.digest === "function") {
        const computedKey = await pageLayoutKey(href);
        if (generation !== this.scopeLoad || location.href !== href) return;
        if (!marker.skipped.includes(computedKey)) {
          key = this.key = computedKey;
          this.legacyKey = legacyRedditLayoutKey(href);
        }
      }
      if (!key) {
        usedSwScope = true;
        const scope = await chrome.runtime.sendMessage({ type: "ALTVIEW_AUTHORING_SCOPE", url: href }) as {
          key: string;
          legacyKey: string | null;
        } | null;
        if (!scope || generation !== this.scopeLoad || location.href !== href) return;
        key = this.key = scope.key;
        this.legacyKey = scope.legacyKey;
      }
    }
    // The per-site "AltView" switch also governs saved layouts; with it off the page stays original.
    this.advanced = prefs.advancedEditing;
    this.siteOff = !isAlternateSiteViewEnabled(location.hostname, prefs, []);
    this.enabled = prefs.enabled && !this.siteOff;
    if (!this.enabled) {
      this.heal.abort();
      this.active = false;
      this.resetDraft();
      this.clearApplied();
      setLayoutEditorActive(false);
      this.render();
      return;
    }
    const ids = readSiteIndex(siteLocal[siteIndexKey(domain)]).map(({ id }) => id);
    const records = await chrome.storage.local.get([...ids, key + PAGE_VIEW_SUFFIX, key]);
    if (generation !== this.scopeLoad || location.href !== href) return;
    pageLocal = records;
    this.entries = listLayoutEntries(records);
    this.view = readPageView(pageLocal[key + PAGE_VIEW_SUFFIX]);
    this.deletedHere = isDeletedPage(pageLocal, key);
    // Views without fingerprints need no heal state; skip the read for them.
    if (this.entries.some((entry) => entry.layout.fingerprints)) await this.heal.load(domain);
    if (generation !== this.scopeLoad || location.href !== href) return;
    const scopeMs = Math.round((performance.now() - scopeStart) * 100) / 100;
    recordPerfMeasure("altview:scope", scopeStart, { scopeMs, usedSwScope, layoutCount: this.entries.length });
    if (scopeMs >= SLOW_APPLY_LOG_MS) {
      console.debug("[AltView] scope loaded", { scopeMs, usedSwScope, layoutCount: this.entries.length });
    }
    if (!this.active) this.replaySaved(generation, 0);
    this.render();
  }

  private replaySaved(generation: number, attempt: number): void {
    if (generation !== this.scopeLoad || this.active || location.href !== this.lastUrl) return;
    if (attempt > 0 && this.applied && this.retained.length > 0 && this.retained.length < this.applied.layout.edits.length) {
      this.retryIncompleteEdits(attempt);
    } else {
      this.applyView(attempt);
    }
    // Reddit can hydrate its post list after the content script starts.
    if (this.incomplete && attempt < 3) {
      this.replayTimer = window.setTimeout(() => this.replaySaved(generation, attempt + 1), 350 * (attempt + 1));
    }
  }

  private retryIncompleteEdits(attempt: number): void {
    const entry = this.applied;
    if (!entry || !this.enabled || this.comparing || !pageTarget()) return;
    const totalStart = performance.now();
    const anchors: AnchorCacheStats = { lookups: 0, hits: 0, tagScans: 0, skippedOverBudget: 0 };
    const editsStart = performance.now();
    withAnchorCache(() => {
      // Drop any edit whose node was replaced by an SPA hydration swap before retrying missing ones.
      const stillConnected: AppliedEdit[] = [];
      let dropped = false;
      for (const item of this.retained) {
        if (item.node.isConnected) {
          stillConnected.push(item);
        } else {
          item.ledger.restore();
          this.appliedEdits.delete(item.edit);
          dropped = true;
        }
      }
      if (dropped) {
        this.retained = stillConnected;
        invalidateAnchorCache(true);
      }
      for (const edit of entry.layout.edits) {
        if (this.appliedEdits.has(edit)) continue;
        const applied = this.tryEdit(edit, this.appliedAnchors);
        if (applied) {
          this.retain(applied);
          invalidateAnchorCache(STRUCTURAL_EDITS.has(edit.kind));
        }
      }
    }, anchors);
    const editsMs = performance.now() - editsStart;
    const totalMs = performance.now() - totalStart;
    this.incomplete = this.retained.length < entry.layout.edits.length;
    this.recordMetrics({
      mode: "retry",
      attempt,
      layoutId: entry.id,
      selectMs: 0,
      checkMs: 0,
      editsMs: Math.round(editsMs * 100) / 100,
      totalMs: Math.round(totalMs * 100) / 100,
      editsTotal: entry.layout.edits.length,
      editsApplied: this.retained.length,
      incomplete: this.incomplete,
      anchors,
    }, totalStart);
  }

  private recordMetrics(metrics: ApplyMetrics, startMs: number): void {
    recordPerfMeasure("altview:apply", startMs, { ...metrics });
    if (metrics.totalMs >= SLOW_APPLY_LOG_MS) {
      console.debug("[AltView] apply timing", metrics);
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
      preview: this.proposal.length > 0,
      session: this.session,
    };
  }

  private onMessage = (message: unknown, sender: chrome.runtime.MessageSender, reply: (response: unknown) => void): boolean => {
    if (sender.id !== chrome.runtime.id || !message || typeof message !== "object") return false;
    const data = message as Record<string, unknown>;
    if (!sender.tab && data.type === "ALTVIEW_AUTHORING_ROUTE") {
      if (!this.onRoute() && !this.key && !this.pendingSpaObserver) void this.loadScope();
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
      this.clearPendingSpa();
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
        const ok = Array.isArray(data.edits) ? this.previewAiEdits(data.edits, data.scope === "page") :
          enhancement !== null && this.previewEnhancement(enhancement, data.scope === "page");
        reply({ ok, reason: ok ? undefined : this.message, state: this.status() });
      }
    }
    if (data.command === "keep" || data.command === "revert") {
      if (data.session !== this.session || data.revision !== this.revision || !this.proposal.length) {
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
    this.clearPendingSpa();
    this.heal.abort();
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
    this.element<HTMLInputElement>(".save .description").value = this.editing?.description ?? "";
    const site = normalizeSiteDomain(location.hostname) ?? location.hostname;
    const kind = pageMatch(location.href, document)?.kind ?? "other";
    this.element('[data-label="similar"]').textContent =
      (kind === "other" ? "Pages like this" : "Other " + pageKindLabel(kind)) + " on " + site;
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
    this.editing = null;
    this.baseSaved = null;
    this.draft = [];
    this.undoHistory.length = 0;
    this.message = "";
    this.revision++;
    this.element(".save").hidden = true;
    this.closeMenu();
    this.endRelocate();
    this.closeTools();
  }

  private cancel(): void {
    if (!this.active) return;
    this.active = false;
    this.resetDraft();
    this.applyView();
    setLayoutEditorActive(false);
    this.render();
  }

  private clearApplied(keepEarly = false): void {
    this.clearProposal();
    for (const { ledger } of this.retained.reverse()) ledger.restore();
    this.retained = [];
    this.appliedEdits.clear();
    this.appliedAnchors = undefined;
    for (const outline of this.changed.values()) outline.remove();
    this.changed.clear();
    if (!keepEarly) removeEarlyStyle();
  }

  private backfillEarlySelectors(entry: LayoutEntry): void {
    if (entry.layout.earlySelectors || this.backfilledEarly.has(entry.id)) return;
    if (!entry.layout.edits.some((edit) => edit.kind === "hide" || edit.kind === "style")) return;
    this.backfilledEarly.add(entry.id);
    const earlySelectors = captureEarlySelectors(entry.layout.edits);
    if (!earlySelectors) return;
    void chrome.runtime.sendMessage({
      type: "ALTVIEW_AUTHORING_BACKFILL", url: location.href, id: entry.id, edits: entry.layout.edits, earlySelectors,
    }).catch(() => {});
  }

  private applyView(attempt = 0): number {
    const totalStart = performance.now();
    // Temporarily disable pre-paint CSS so clean-page checks, geometry, and drift detection see native layout.
    const early = getEarlyStyle();
    if (early?.sheet) early.sheet.disabled = true;
    this.clearApplied(true);
    this.incomplete = false;
    if (!this.active) this.applied = null;
    if (!this.enabled || this.comparing) {
      removeEarlyStyle();
      return 0;
    }
    if (!pageTarget()) {
      if (early?.sheet) early.sheet.disabled = false;
      this.incomplete = !this.active;
      return 0;
    }
    const anchorStats: AnchorCacheStats = { lookups: 0, hits: 0, tagScans: 0, skippedOverBudget: 0 };
    if (this.active) {
      removeEarlyStyle();
      const editsStart = performance.now();
      withAnchorCache(() => {
        for (const edit of this.draft) {
          const applied = this.tryEdit(edit);
          if (applied) {
            this.retain(applied);
            invalidateAnchorCache(STRUCTURAL_EDITS.has(edit.kind));
          }
        }
      }, anchorStats);
      const editsMs = performance.now() - editsStart;
      this.recordMetrics({
        mode: "editor",
        attempt,
        layoutId: this.editing?.id ?? null,
        selectMs: 0,
        checkMs: 0,
        editsMs: Math.round(editsMs * 100) / 100,
        totalMs: Math.round((performance.now() - totalStart) * 100) / 100,
        editsTotal: this.draft.length,
        editsApplied: this.retained.length,
        incomplete: false,
        anchors: anchorStats,
      }, totalStart);
      return this.retained.length;
    }
    let selectMs = 0;
    let checkMs = 0;
    let editsMs = 0;
    withAnchorCache(() => {
      // "Pages like this" means pages of the same kind (every post, every feed), from the address
      // and the page; older layouts without a recorded kind still match by their exact structure.
      const selectStart = performance.now();
      const here = pageMatch(this.lastUrl, document);
      const byKind = new Set<string>();
      const ctx = this.key && pageContext(this.lastUrl, this.key, this.legacyKey, (entry) => {
        const saved = entry.match ?? pageMatch(entry.url, null);
        if (saved && here && samePageKind(saved, here) && entry.layout.edits.length > 0) {
          byKind.add(entry.id);
          this.similarIds.add(entry.id);
          return true;
        }
        if (entry.match) return false;
        // Kept for views saved before page kinds were recorded, even once they have fingerprints: a backfilled
        // old view must not stop applying where it always did. Views saved now have a kind and never get here.
        const match = !!entry.layout.structure && entry.layout.edits.length > 0 &&
          pageStructure(entry.layout.edits) === entry.layout.structure;
        if (match) this.similarIds.add(entry.id);
        return match;
      }, this.deletedHere);
      this.similarIds = new Set();
      if (!ctx) {
        selectMs = performance.now() - selectStart;
        return;
      }
      const { ordered, choice } = chooseLayout(this.entries, this.view, ctx);
      selectMs = performance.now() - selectStart;
      this.original = choice === "original" || choice === "built-in";
      this.healTargets.clear();
      this.healSkipped.clear();
      if (choice !== "layout") {
        removeEarlyStyle();
        // The user switched to the original page: no drift check should run for views that are not shown.
        if (this.original) this.heal.abort();
        // A page with the same structure can still be loading.
        this.incomplete = choice === "none" && this.entries.some((entry) => entry.enabled && entry.appliesTo === "similar");
        return;
      }
      this.incomplete = true;
      const domain = normalizeSiteDomain(location.hostname);
      let activeEarlyCss: string | null = null;
      for (const entry of ordered) {
        // A view with fingerprints knows what it expects of the page: one that no longer matches is left off
        // (the site's own layout stays). Hits and failures are only recorded later, at the idle check, so an
        // element that arrives a few seconds late is not taken for a change. Older views apply as they always did.
        const checkStart = performance.now();
        let anchors: ReadonlyMap<string, LayoutAnchor> | undefined;
        if (entry.layout.fingerprints && domain) {
          const key = shapeKey(domain, here?.kind ?? "other", here?.template ?? "/", entry.id);
          const verdict = this.heal.beforeApply(key, entry.layout, entry.appliesTo, this.idlePass);
          this.healTargets.set(entry.id, key);
          if (!verdict.apply) {
            checkMs += performance.now() - checkStart;
            this.healSkipped.add(entry.id);
            continue;
          }
          anchors = verdict.anchors;
        } else {
          // The page is still unedited here, which is when an old view's elements can be described.
          void this.heal.backfill(entry);
        }
        // Upgrade older saved layouts that already have fingerprints with safe pre-paint CSS selectors.
        if (entry.layout.fingerprints) this.backfillEarlySelectors(entry);
        checkMs += performance.now() - checkStart;
        const rebound = anchors && anchors.size ? new Set(anchors.keys()) : undefined;
        const earlyCss = compileLayoutEarlyCss(entry, rebound);
        const editsStart = performance.now();
        const deferredEdits: LayoutEdit[] = [];
        for (const edit of entry.layout.edits) {
          // Resolve early-CSS-covered anchors while earlyStyle is disabled (native visibility),
          // then enable earlyStyle BEFORE non-early edits (e.g. geometry) measure space.
          if (earlyCss && isEditFullyCoveredByEarlyCss(edit, entry.layout.earlySelectors, rebound)) {
            const resolvedEdit = anchors ? substituteAnchors(edit, anchors) : edit;
            const node = resolvedEdit.kind === "page" ? document.body :
              "target" in resolvedEdit && resolvedEdit.target ? resolveAnchor(resolvedEdit.target) : null;
            if (node) this.retain({ edit, node, ledger: new TransactionLedger() });
          } else {
            deferredEdits.push(edit);
          }
        }
        if (earlyCss) {
          setEarlyStyle(entry.id, earlyCss);
          if (deferredEdits.length) invalidateAnchorCache(false);
        } else {
          removeEarlyStyle();
        }
        for (const edit of deferredEdits) {
          const applied = this.tryEdit(edit, anchors);
          if (applied) {
            this.retain(applied);
            invalidateAnchorCache(STRUCTURAL_EDITS.has(edit.kind));
          }
        }
        editsMs += performance.now() - editsStart;
        // A layout matched by its exact structure only fits when every edit finds its place. One matched
        // by page kind applies the edits that find their place (a hidden post exists on one feed only),
        // as long as at least one does.
        const exact = entry.pageKey === this.key || (entry.legacyKey && entry.legacyKey === this.legacyKey);
        const fits = byKind.has(entry.id) ? this.retained.length > 0 : this.retained.length === entry.layout.edits.length;
        if (entry.appliesTo === "similar" && !exact && !fits) {
          this.clearApplied();
          invalidateAnchorCache(true);
          continue;
        }
        this.applied = entry;
        this.appliedAnchors = anchors;
        activeEarlyCss = earlyCss;
        this.incomplete = this.retained.length < entry.layout.edits.length;
        break;
      }
      if (!this.applied || !activeEarlyCss) removeEarlyStyle();
      // A repair reads the site's own layout; once a view's edits are on the page it must stop.
      if (this.retained.length > 0) this.heal.abortRepair();
      if (this.applied && this.retained.length > 0 && this.reportedUsageUrl !== this.lastUrl) {
        this.reportedUsageUrl = this.lastUrl;
        sendTelemetryUsage({
          kind: "saved_view",
          component: "saved_view",
          hostname: location.hostname,
        });
      }
      if (this.healTargets.size) this.heal.scheduleIdle(() => void this.healIdle());
    }, anchorStats);
    this.recordMetrics({
      mode: this.idlePass ? "idle" : "apply",
      attempt,
      layoutId: this.applied?.id ?? null,
      selectMs: Math.round(selectMs * 100) / 100,
      checkMs: Math.round(checkMs * 100) / 100,
      editsMs: Math.round(editsMs * 100) / 100,
      totalMs: Math.round((performance.now() - totalStart) * 100) / 100,
      editsTotal: this.applied?.layout.edits.length ?? 0,
      editsApplied: this.retained.length,
      incomplete: this.incomplete,
      anchors: anchorStats,
    }, totalStart);
    return this.retained.length;
  }

  /**
   * The idle check, once per page load. It runs applyView again: that puts the page back, judges each saved view
   * with fingerprints on the clean page (in `beforeApply`) and applies again, all in one task, so nothing is
   * painted in between and the judgement never sees the view's own edits. Then it records what was judged and
   * settles pending repairs: the shown view's against what applied, and any view judged hard-blocked as failed.
   * A view that was reached but not shown for another reason keeps its pending repair for a later load.
   */
  private async healIdle(): Promise<void> {
    const url = this.lastUrl;
    if (this.active || !this.enabled || this.comparing) return;
    await this.heal.reload();
    if (this.lastUrl !== url || this.active || !this.enabled || this.comparing) return;
    this.healTargets.clear();
    this.healSkipped.clear();
    this.idlePass = true;
    try {
      this.applyView();
    } finally {
      this.idlePass = false;
    }
    this.render();
    const shown = this.applied;
    const shownApplied = shown ? appliedAnchorIds(shown.layout, new Set(this.retained.map(({ edit }) => edit))) : new Set<string>();
    for (const [id, key] of [...this.healTargets]) {
      const entry = this.entries.find((item) => item.id === id);
      if (!entry?.layout.fingerprints) continue;
      const verdict = await this.heal.idleCheck(key, entry.layout, entry.appliesTo);
      if (verdict === "aborted" || this.lastUrl !== url || this.active) return;
      if (shown?.id === id) await this.heal.afterApply(key, shownApplied);
      else if (verdict === "skip") await this.heal.afterApply(key, new Set());
    }
  }

  /**
   * Called when the idle check finds a saved view hard-drifted. The view was skipped, so the page shows the site's
   * own layout, which is what repair must read: it starts only while that view is skipped and nothing of any view
   * is applied, and stops as soon as that stops being true (the heal runtime aborts it on every other change).
   */
  private async repairDrifted(key: string, broken: BrokenElement[], taken: ReadonlySet<HTMLElement>): Promise<void> {
    const url = this.lastUrl;
    const skipped = [...this.healTargets].some(([id, target]) => target === key && this.healSkipped.has(id));
    const clean = () => skipped && this.lastUrl === url && this.enabled && !this.active && !this.comparing &&
      !this.applied && this.retained.length === 0;
    try {
      await this.heal.repair(key, broken, { choose: chooseCandidate, locate: anchorFor, isClean: clean, taken });
    } catch {
      // Repair is best effort: the site's own layout stays.
    }
  }

  private tryEdit(edit: LayoutEdit, anchors?: ReadonlyMap<string, LayoutAnchor>): AppliedEdit | null {
    const ledger = new TransactionLedger();
    try {
      const node = applyEdit(ledger, anchors ? substituteAnchors(edit, anchors) : edit);
      if (node) return { edit, node, ledger };
    } catch {
      // The site can replace a destination while an edit is being applied.
    }
    ledger.restore();
    return null;
  }

  private retain(applied: AppliedEdit): void {
    this.retained.push(applied);
    this.appliedEdits.add(applied.edit);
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
    for (const { ledger } of this.proposal.reverse()) ledger.restore();
    this.proposal = [];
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
    const applied = this.tryEdit(edit);
    this.proposal = applied ? [applied] : [];
    const ok = applied !== null;
    this.message = ok ? "Enhancement preview. Keep it or revert it in the Configuration Center."
      : "That enhancement does not fit this selection.";
    this.render();
    return ok;
  }

  /** The page's suggestions, all together or not at all: each is checked against this page before any is shown. */
  private previewAiEdits(suggested: unknown[], wholePage: boolean): boolean {
    this.clearProposal();
    this.revision++;
    const parsed = readAiEdits({ edits: suggested });
    const selected = wholePage ? null : this.selected;
    const target = selected && anchorFor(selected);
    const list = selected && this.listContainer(selected);
    const edits = "edits" in parsed ? aiEditsToLayoutEdits(parsed.edits, target, list && anchorFor(list)) : parsed;
    if ("reason" in edits) {
      this.message = edits.reason;
      this.render();
      return false;
    }
    if (this.draft.length + edits.edits.length > MAX_LAYOUT_EDITS) {
      this.message = "This layout already has the maximum number of edits.";
    } else if (edits.edits.some((edit) => edit.kind === "page") && this.pageEdit()) {
      this.message = "Reader mode or a theme is already set. Change it from the toolbar.";
    } else {
      const applied: AppliedEdit[] = [];
      for (const edit of edits.edits) {
        const result = this.tryEdit(edit);
        if (!result) break;
        applied.push(result);
      }
      if (applied.length === edits.edits.length) {
        this.proposal = applied;
        this.message = "Previewing " + applied.length + (applied.length === 1 ? " change" : " changes") +
          ". Keep them or revert them in the Configuration Center.";
        this.render();
        return true;
      }
      // One change does not fit: show none of them rather than part of the suggestion.
      for (const { ledger } of applied.reverse()) ledger.restore();
      this.message = "Part of that suggestion does not fit this " + (wholePage ? "page" : "selection") + ", so none of it was applied.";
    }
    this.render();
    return false;
  }

  private keepEnhancement(): void {
    if (!this.proposal.length) return;
    this.rememberDraft();
    this.draft = [...this.draft, ...this.proposal.map(({ edit }) => edit)];
    for (const applied of this.proposal) this.retain(applied);
    this.proposal = [];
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
    if (this.reloc && this.reloc.pointer === null && this.active) {
      // Choosing a destination: the click picks the column under the pointer.
      if (event.composedPath().includes(this.host)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.pointRelocate(event.clientX, event.clientY);
      this.commitRelocate();
      this.render();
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
    this.closeTools();
    this.pickedElement = node;
    this.selected = selectable(node);
    this.picking = !this.selected;
    this.hover = this.hoverSource = null;
    this.revision++;
    this.message = this.selected ? "" : "AltView can’t edit that element. Try another one.";
  }

  private startPicking(): void {
    this.clearProposal();
    this.closeTools();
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
    if (this.reloc && this.reloc.pointer === null) {
      this.pointRelocate(event.clientX, event.clientY);
      return;
    }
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
    if (!this.active && !this.selectionUiVisible && this.changed.size === 0) return;
    if (this.selected && !this.selected.isConnected) this.selected = null;
    if (this.hover && !this.hover.isConnected) this.hover = null;
    const node = this.active && !this.comparing && !this.drag && this.selected ? this.selected : null;
    this.selectionUiVisible = this.active;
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
    this.element(".drag-tip").hidden = !geometry;
    reset.hidden = !visible || !node || !this.changed.has(node);
    reset.disabled = this.saving || this.geometryDrag !== null;
    handles.hidden = !visible || !node;
    if (handles.hidden && !this.element(".tools-menu").hidden) this.closeMenu();
    if (rect && !handles.hidden) {
      // Above the selection, else inside its top edge when it is tall enough, else below it.
      const height = handles.offsetHeight;
      const top = rect.y - height - 4 >= 4 ? rect.y - height - 4 :
        rect.height >= height * 2 ? Math.max(4, rect.y + 4) :
        rect.y + rect.height + 4 + height <= innerHeight ? rect.y + rect.height + 4 : Math.max(4, rect.y + 4);
      // Never under the editor's own bar, which would leave its buttons unreachable.
      const bar = this.element(".bar");
      const limit = bar.hidden ? innerHeight : bar.getBoundingClientRect().top - height - 6;
      handles.style.top = Math.max(4, Math.min(top, limit)) + "px";
      handles.style.left = Math.max(4, Math.min(innerWidth - handles.offsetWidth - 4, rect.x)) + "px";
      this.element(".tools-menu").classList.toggle("up", Number.parseFloat(handles.style.top) > innerHeight / 2);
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
    const applied = this.appliedFor("style", this.selected)?.edit;
    if (applied?.kind === "style") return applied.preset;
    const target = this.selected && anchorFor(this.selected);
    const edit = target && this.draft.find((entry) => entry.kind === "style" && sameAnchor(entry.target, target));
    return edit && edit.kind === "style" ? edit.preset : {};
  }

  private pageEdit(): Extract<LayoutEdit, { kind: "page" }> | undefined {
    return this.draft.find((edit): edit is Extract<LayoutEdit, { kind: "page" }> => edit.kind === "page");
  }

  private render(): void {
    const bar = this.element(".bar");
    bar.hidden = !this.active;
    if (this.active) {
      bar.dataset.saving = String(this.saving);
      bar.setAttribute("aria-busy", String(this.saving));
      this.element(".spinner").hidden = !this.saving;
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
      button("reader").disabled = busy || this.proposal.length > 0;
      button("reader").setAttribute("aria-pressed", String(!!page?.reader));
      const theme = this.element<HTMLSelectElement>('[data-control="theme"]');
      theme.disabled = busy || this.proposal.length > 0;
      theme.value = page?.theme ?? "";
      const saveOpen = !this.element(".save").hidden && this.canSave();
      if (!this.canSave()) this.element(".save").hidden = true;
      button("save").hidden = saveOpen;
      button("save").disabled = !this.canSave() || this.comparing || this.proposal.length > 0 || this.saving;
      this.element(".save button[type=submit]").toggleAttribute(
        "disabled",
        this.saving || this.comparing || this.proposal.length > 0 || !this.canSave(),
      );
      button("cancel-save").disabled = this.saving;
      for (const field of this.root.querySelectorAll<HTMLInputElement>(".save input")) field.disabled = this.saving;
      button("exit").disabled = this.saving;
      button("add").disabled = busy || this.proposal.length > 0;
      if (button("add").disabled) this.closeMenu();
      this.renderMoreControls(busy);
      button("hidden-list").disabled = this.saving;
      button("edit-list").disabled = this.saving;
      button("ask").disabled = this.saving;
      button("original").disabled = this.saving;
      button("original").setAttribute("aria-pressed", String(this.comparing));
      button("original").textContent = this.comparing ? "Show draft" : "Show original";
      const selected = elementDescription(this.selected);
      this.element(".menu-target").textContent = selected ? "Adds to the selected " + selected + "." : "Adds to the whole page.";
      this.element(".meta").textContent = this.reloc ? RELOCATE_HELP : this.message || (this.comparing ? "Showing the original page." :
        this.picking && !selected ? "Click an element on the page to edit it. Press Escape to stop." :
          selected ? selected + " selected. Drag it to move it, use the buttons beside it, or ⋯ for more." :
            "Pick an element, or use the toolbar for page-wide changes.");
    }
    this.drawSelection();
  }

  private closeMenu(): void {
    for (const menu of this.root.querySelectorAll<HTMLElement>(".menu")) menu.hidden = true;
    this.element(".note-form").hidden = true;
    this.element('[data-action="add"]').setAttribute("aria-expanded", "false");
    this.element('[data-action="hidden-list"]').setAttribute("aria-expanded", "false");
    this.element('[data-action="edit-list"]').setAttribute("aria-expanded", "false");
    this.element('[data-action="more-tools"]').setAttribute("aria-expanded", "false");
  }

  private closeTools(): void {
    this.element(".filter-form").hidden = true;
    this.element(".text-form").hidden = true;
  }

  private userInitiated(event: Event): boolean {
    return event.isTrusted && (event.type !== "submit" || performance.now() - this.lastUserInput < 2000);
  }

  private action(event: Event): void {
    if (this.saving || !event.isTrusted) return;
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    const action = button?.dataset.action;
    if (!action) return;
    if (action !== "relocate") {
      this.message = "";
      this.endRelocate();
    }
    // Stepwise controls in the "⋯" menu keep it open so they can be pressed again.
    const stepwise = !!button?.closest(".tools-menu") && ["text-smaller", "text-larger", "up", "down"].includes(action);
    if (action !== "add" && action !== "add-note" && action !== "hidden-list" && action !== "show-again" &&
        action !== "edit-list" && action !== "remove-edit" && action !== "more-tools" && !stepwise) this.closeMenu();
    if (action !== "filter" && action !== "text" && action !== "filter-remove" && action !== "text-remove") this.closeTools();
    switch (action) {
      case "ask":
        this.askRequest++;
        this.revision++;
        void chrome.runtime.sendMessage({ type: "ALTVIEW_AUTHORING_OPEN_PANEL" }).catch(() => {});
        break;
      case "add": {
        const menu = this.element(".add-menu");
        const opening = menu.hidden;
        this.closeMenu();
        menu.hidden = !opening;
        this.element('[data-action="add"]').setAttribute("aria-expanded", String(opening));
        break;
      }
      case "more-tools": {
        const menu = this.element(".tools-menu");
        const opening = menu.hidden;
        this.closeMenu();
        menu.hidden = !opening;
        this.element('[data-action="more-tools"]').setAttribute("aria-expanded", String(opening));
        break;
      }
      case "hidden-list": {
        const menu = this.element(".hidden-menu");
        const opening = menu.hidden;
        this.closeMenu();
        menu.hidden = !opening;
        this.element('[data-action="hidden-list"]').setAttribute("aria-expanded", String(opening));
        break;
      }
      case "edit-list": {
        const menu = this.element(".edit-menu");
        const opening = menu.hidden;
        this.closeMenu();
        menu.hidden = !opening;
        this.element('[data-action="edit-list"]').setAttribute("aria-expanded", String(opening));
        break;
      }
      case "remove-edit": this.removeEdit(Number(button?.dataset.edit)); break;
      case "show-again": this.showAgain(Number(button?.dataset.edit)); break;
      case "relocate":
        // Pointer presses start the drag; a keyboard press goes straight to choosing a destination.
        if (!this.reloc && event instanceof MouseEvent && event.detail === 0 && this.selected) this.beginRelocate(this.selected);
        break;
      case "filter": this.toggleFilterForm(); break;
      case "filter-remove": this.removeFilter(); break;
      case "text": this.toggleTextForm(); break;
      case "text-remove": this.removeText(); break;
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
    } else if (select.dataset.control === "pin" && this.selected) {
      const side = value === "left" || value === "right" ? value : null;
      if (this.setSingleEdit("pin", this.selected, side && ((target) => ({ kind: "pin", target, side })),
        "This can’t be pinned here. Try a card or column that sits beside the main content.")) {
        this.message = side ? "Pinned to the " + side + ". It collapses back into the page on narrow screens." : "Unpinned.";
      }
    } else if (select.dataset.control === "grid") {
      const list = this.listContainer(this.selected);
      const columns: GridColumns | null = value === "2" ? 2 : value === "3" ? 3 : value === "auto" ? "auto" : null;
      if (list && this.setSingleEdit("grid", list, columns && ((target) => ({ kind: "grid", target, columns })),
        "This list can’t be shown as a grid here.")) {
        this.message = columns ? "Showing the list as a grid." : "Grid off.";
      }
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
    const existingApplied = this.appliedFor("style", this.selected);
    const target = (existingApplied?.edit.kind === "style" ? existingApplied.edit.target : null) ?? this.selectedTarget();
    if (!target) return;
    const index = existingApplied ? this.draft.indexOf(existingApplied.edit)
      : this.draft.findIndex((edit) => edit.kind === "style" && sameAnchor(edit.target, target));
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
    if (event.button !== 0) return;
    if (this.beginGeometryDrag(handle, mode, event.pointerId, event.clientX, event.clientY)) event.preventDefault();
  }

  private beginGeometryDrag(handle: HTMLElement, mode: GeometryHandle, pointer: number, x: number, y: number): boolean {
    const node = this.selected;
    if (!this.active || this.saving || this.comparing ||
        this.drag || this.geometryDrag || !node || !canAdjustGeometry(node)) return false;
    const base = inspectGeometry(node);
    if (!base || !anchorFor(node)) {
      this.message = "Select a recognizable block to position or resize it.";
      this.render();
      return false;
    }
    this.geometryDrag = { handle, mode, pointer, x, y, base, preview: new TransactionLedger(), delta: null };
    this.suppressDragClick = true;
    this.picking = false;
    handle.setPointerCapture(pointer);
    return true;
  }

  /** Pressing on the selected block itself; it becomes a position drag once the pointer moves a little. */
  private pressSelected(event: PointerEvent): void {
    this.press = null;
    const node = this.selected;
    if (!this.active || !node || this.comparing || this.saving || this.drag || this.geometryDrag ||
        this.reloc || event.button !== 0 || !event.isPrimary || !event.isTrusted) return;
    const path = event.composedPath();
    if (path.includes(this.host) || !path.includes(node) ||
        path.some((item) => item instanceof HTMLElement && item.hasAttribute("data-altview-toggle"))) return;
    if (this.element(".position-handle").hidden) return;
    this.press = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
    // Keeps the press from selecting text or starting the page's own drag of a link or image.
    event.preventDefault();
  }

  private movePress(event: PointerEvent): void {
    const press = this.press;
    if (!press || press.pointer !== event.pointerId) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5) return;
    this.press = null;
    this.closeMenu();
    // The editor's own host takes the pointer, so the page sees no hover or drag while it moves.
    if (this.beginGeometryDrag(this.host, "position", press.pointer, press.x, press.y)) {
      this.updateGeometryDrag(event.clientX, event.clientY);
    }
  }

  private geometryDelta(mode: GeometryHandle, x: number, y: number): GeometryDelta | null {
    const clamp = (value: number) => Math.max(-MAX_GEOMETRY_DELTA, Math.min(MAX_GEOMETRY_DELTA, Math.round(value)));
    x = clamp(x);
    y = clamp(y);
    return readGeometryDelta(mode === "position"
      ? { x, y, width: 0, height: 0 }
      : { x: mode.x === -1 ? x : 0, y: mode.y === -1 ? y : 0, width: x * mode.x, height: y * mode.y });
  }

  private tryGeometryPreview(drag: GeometryDrag, candidate: GeometryDelta): boolean {
    drag.preview.restore();
    return previewGeometry(drag.preview, drag.base, candidate);
  }

  private resolvePositionDrag(drag: GeometryDrag, delta: GeometryDelta): { applied: GeometryDelta; hitEdge: boolean } | null {
    if (this.tryGeometryPreview(drag, delta)) return { applied: delta, hitEdge: false };
    if (drag.mode !== "position") return null;

    // When diagonal mouse wobble hits an adjacent block on the minor axis, keep sliding along the free axis.
    const baseDelta = drag.delta ?? { x: 0, y: 0, width: 0, height: 0 };
    if (delta.x !== 0 && delta.y !== 0) {
      const axis = Math.abs(delta.x) >= Math.abs(delta.y)
        ? { ...delta, y: baseDelta.y }
        : { ...delta, x: baseDelta.x };
      if ((axis.x !== baseDelta.x || axis.y !== baseDelta.y) && this.tryGeometryPreview(drag, axis)) {
        return { applied: axis, hitEdge: true };
      }
      const zeroOther = Math.abs(delta.x) >= Math.abs(delta.y)
        ? { ...delta, y: 0 }
        : { ...delta, x: 0 };
      if ((zeroOther.x !== axis.x || zeroOther.y !== axis.y) && this.tryGeometryPreview(drag, zeroOther)) {
        return { applied: zeroOther, hitEdge: true };
      }
    }

    // Only clamp toward a closer edge after the drag has already found clear space (never from origin into a tight gap).
    if (!drag.delta) return null;
    let lo = 0;
    let hi = 1;
    let best: GeometryDelta | null = null;
    for (let step = 0; step < 6; step++) {
      const mid = (lo + hi) / 2;
      const candidate = readGeometryDelta({
        x: Math.round(drag.delta.x + (delta.x - drag.delta.x) * mid),
        y: Math.round(drag.delta.y + (delta.y - drag.delta.y) * mid),
        width: 0,
        height: 0,
      });
      if (!candidate || (candidate.x === drag.delta.x && candidate.y === drag.delta.y)) {
        lo = mid;
        continue;
      }
      if (this.tryGeometryPreview(drag, candidate)) {
        best = candidate;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return best ? { applied: best, hitEdge: true } : null;
  }

  private updateGeometryDrag(x: number, y: number): void {
    const drag = this.geometryDrag;
    if (!drag) return;
    const delta = this.geometryDelta(drag.mode, x - drag.x, y - drag.y);
    drag.preview.restore();
    const resolved = delta ? this.resolvePositionDrag(drag, delta) : null;
    if (!delta) {
      drag.delta = null;
    } else if (resolved) {
      drag.delta = resolved.applied;
      const rect = drag.base.node.getBoundingClientRect();
      this.message = resolved.hitEdge
        ? "The edge of the available space. Release to keep the last clear position or size."
        : drag.mode === "position"
          ? `Offset from start: ${resolved.applied.x}, ${resolved.applied.y} px.`
          : `Size: ${Math.round(rect.width)} × ${Math.round(rect.height)} px.`;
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

  /** The list or feed a grid or filter applies to: the list the selection belongs to, else the selection itself. */
  private listContainer(node: HTMLElement | null): HTMLElement | null {
    if (!node) return null;
    const parent = node.parentElement;
    if (parent && canGrid(parent) && listItems(parent).includes(node)) return parent;
    return canGrid(node) ? node : null;
  }

  private textTarget(): HTMLElement | null {
    for (const node of [this.pickedElement, this.selected]) {
      if (node && isPlainText(node) && (node === this.selected || !!this.selected?.contains(node))) return node;
    }
    return null;
  }

  /** The edit of one kind currently applied to a node, if any. Anchors change when an edit changes the node, so nodes are the key. */
  private appliedFor(kind: LayoutEdit["kind"], node: HTMLElement | null): AppliedEdit | undefined {
    return node ? this.retained.find((entry) => entry.node === node && entry.edit.kind === kind) : undefined;
  }

  /** Sets, replaces or removes the one edit of a kind that an element can have. */
  private setSingleEdit(
    kind: "pin" | "grid" | "filter" | "text", node: HTMLElement, make: ((target: LayoutAnchor) => LayoutEdit) | null, failure: string,
  ): boolean {
    const existing = this.appliedFor(kind, node);
    const previous = existing && "target" in existing.edit ? existing.edit.target : null;
    const target = previous ?? anchorFor(node);
    if (!target) {
      this.message = "AltView could not identify this element for future visits.";
      return false;
    }
    const next = this.draft.slice();
    const index = existing ? next.indexOf(existing.edit) : -1;
    const edit = make ? make(target) : null;
    if (index >= 0) {
      if (edit) next[index] = edit;
      else next.splice(index, 1);
    } else if (edit) next.push(edit);
    else return true;
    return this.commitDraft(next, failure);
  }

  private renderMoreControls(busy: boolean): void {
    const selected = this.selected;
    const control = (name: string) => this.element<HTMLSelectElement>(`[data-control="${name}"]`);
    const action = (name: string) => this.element<HTMLButtonElement>(`[data-action="${name}"]`);
    const list = this.listContainer(selected);
    action("relocate").hidden = !selected || !canRelocate(selected);
    action("relocate").disabled = busy;
    control("pin").hidden = !selected || !canPin(selected);
    control("pin").disabled = busy;
    const pinned = this.appliedFor("pin", selected)?.edit;
    control("pin").value = pinned?.kind === "pin" ? pinned.side : "";
    control("grid").hidden = !list;
    control("grid").disabled = busy;
    const grid = this.appliedFor("grid", list)?.edit;
    control("grid").value = grid?.kind === "grid" ? String(grid.columns) : "";
    action("filter").hidden = !list;
    action("filter").disabled = busy;
    action("text").hidden = !this.textTarget();
    action("text").disabled = busy;
    const rows = this.hiddenEntries();
    const toggle = action("hidden-list");
    toggle.hidden = !rows.length || this.comparing;
    toggle.textContent = "Hidden on this page (" + rows.length + ")";
    const signature = JSON.stringify(rows.map(({ name, how }) => [name, how]));
    const items = this.element(".hidden-items");
    if (items.dataset.signature !== signature) {
      items.dataset.signature = signature;
      items.replaceChildren(...rows.map(({ name, how }, index) => {
        const row = document.createElement("li");
        const what = document.createElement("span");
        what.className = "what";
        what.textContent = name;
        const kind = document.createElement("span");
        kind.className = "how";
        kind.textContent = how;
        const again = document.createElement("button");
        again.type = "button";
        again.dataset.action = "show-again";
        again.dataset.edit = String(rows[index].index);
        again.textContent = "Show again";
        again.setAttribute("aria-label", "Show again: " + name);
        row.append(what, kind, again);
        return row;
      }));
    }
    if (!rows.length || this.comparing) this.element(".hidden-menu").hidden = true;
    this.renderEditList();
  }

  /** Advanced: every edit of the layout in plain words, each with its own Remove button. */
  private renderEditList(): void {
    const wrapper = this.element(".edit-list");
    const show = this.advanced && this.draft.length > 0 && !this.comparing;
    wrapper.hidden = !show;
    if (!show) {
      this.element(".edit-menu").hidden = true;
      return;
    }
    this.element('[data-action="edit-list"]').textContent = "All edits (" + this.draft.length + ")";
    const rows = this.draft.map((edit, index) => {
      const node = this.retained.find((entry) => entry.edit === edit)?.node;
      return { index, text: describeEdit(edit, node ? describeBlock(node) : "an item that isn’t on this page") };
    });
    const signature = JSON.stringify(rows.map(({ text }) => text));
    const items = this.element(".edit-items");
    if (items.dataset.signature === signature) return;
    items.dataset.signature = signature;
    items.replaceChildren(...rows.map(({ index, text }) => {
      const row = document.createElement("li");
      const what = document.createElement("span");
      what.className = "what";
      what.textContent = text;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.dataset.action = "remove-edit";
      remove.dataset.edit = String(index);
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove: " + text);
      row.append(what, remove);
      return row;
    }));
  }

  private removeEdit(index: number): void {
    if (!this.advanced || !Number.isInteger(index) || index < 0 || index >= this.draft.length || this.comparing || this.saving) return;
    if (this.commitDraft(this.draft.filter((_, position) => position !== index), "That can’t be removed right now.")) {
      this.message = "Removed. Use Undo to bring it back.";
    }
  }

  /** Everything the user hid, collapsed, filtered or reworded, by a name they can recognise. */
  private hiddenEntries(): { index: number; name: string; how: string }[] {
    const rows: { index: number; name: string; how: string }[] = [];
    this.draft.forEach((edit, index) => {
      if (edit.kind !== "hide" && edit.kind !== "collapse" && edit.kind !== "filter" && edit.kind !== "text") return;
      const node = this.retained.find((entry) => entry.edit === edit)?.node;
      const name = node ? describeBlock(node) : "An item that isn’t on this page";
      const how = edit.kind === "hide" ? "hidden" : edit.kind === "collapse" ? "collapsed" :
        edit.kind === "filter" ? (edit.mode === "hide" ? "hiding items with " : "dimming items with ") + edit.keywords.join(", ") : "text replaced";
      rows.push({ index, name, how });
    });
    return rows;
  }

  private showAgain(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.draft.length || this.comparing || this.saving) return;
    if (this.commitDraft(this.draft.filter((_, position) => position !== index), "That can’t be shown again right now.")) {
      this.message = "Shown again. Use Undo to hide it once more.";
    }
  }

  private toggleFilterForm(): void {
    const list = this.listContainer(this.selected);
    const form = this.element<HTMLFormElement>(".filter-form");
    const opening = form.hidden;
    this.closeTools();
    if (!opening || !list) return;
    const existing = this.appliedFor("filter", list)?.edit;
    const words = form.querySelector<HTMLInputElement>(".words")!;
    words.value = existing?.kind === "filter" ? existing.keywords.join(", ") : "";
    for (const radio of form.querySelectorAll<HTMLInputElement>('input[name="filter-mode"]')) {
      radio.checked = radio.value === (existing?.kind === "filter" ? existing.mode : "hide");
    }
    this.element('[data-action="filter-remove"]').hidden = !existing;
    form.hidden = false;
    words.focus();
  }

  private submitFilter(): void {
    const list = this.listContainer(this.selected);
    if (!list || this.saving || this.comparing) return;
    const form = this.element<HTMLFormElement>(".filter-form");
    const entered = form.querySelector<HTMLInputElement>(".words")!.value.split(/[,\n]/).map((word) => word.trim()).filter(Boolean);
    const keywords = readKeywords(entered);
    if (!keywords) {
      this.message = "Type 1 to " + MAX_FILTER_WORDS + " words separated by commas, each up to " + MAX_FILTER_WORD_LENGTH + " characters.";
      this.render();
      return;
    }
    const mode = form.querySelector<HTMLInputElement>('input[name="filter-mode"]:checked')?.value === "dim" ? "dim" : "hide";
    this.message = "";
    if (this.setSingleEdit("filter", list, (target) => ({ kind: "filter", target, keywords, mode }), "That filter does not fit this list.")) {
      this.message = "Items that mention those words are " + (mode === "hide" ? "hidden" : "dimmed") + ", including ones that load later.";
      this.closeTools();
    }
    this.render();
  }

  private removeFilter(): void {
    const list = this.listContainer(this.selected);
    if (list && this.setSingleEdit("filter", list, null, "That filter could not be removed.")) this.message = "Filter removed.";
    this.closeTools();
    this.render();
  }

  private toggleTextForm(): void {
    const node = this.textTarget();
    const form = this.element<HTMLFormElement>(".text-form");
    const opening = form.hidden;
    this.closeTools();
    if (!opening || !node) return;
    form.querySelector<HTMLInputElement>(".new-text")!.value = plainTextOf(node).slice(0, MAX_REPLACED_TEXT);
    this.element('[data-action="text-remove"]').hidden = !this.appliedFor("text", node);
    form.hidden = false;
    form.querySelector<HTMLInputElement>(".new-text")!.select();
  }

  private submitText(): void {
    const node = this.textTarget();
    if (!node || this.saving || this.comparing) return;
    const text = readReplacementText(this.element<HTMLInputElement>(".new-text").value);
    this.message = "";
    if (!text) {
      this.message = "Type the new words on one line, up to " + MAX_REPLACED_TEXT + " characters.";
    } else if (text === plainTextOf(node)) {
      this.message = "That is already the text.";
    } else if (this.setSingleEdit("text", node, (target) => ({ kind: "text", target, text }), "This text can’t be replaced here.")) {
      this.message = "Text replaced. Only you see this change; the site itself is not edited.";
      this.closeTools();
    }
    this.render();
  }

  private removeText(): void {
    const node = this.textTarget();
    if (node && this.setSingleEdit("text", node, null, "The original text could not be restored.")) this.message = "Original text restored.";
    this.closeTools();
    this.render();
  }

  private beginRelocate(source: HTMLElement): boolean {
    const targets = relocationTargets(source);
    if (!targets.length || !anchorFor(source)) {
      this.message = "There is no other column on this page to move this into.";
      this.render();
      return false;
    }
    this.closeMenu();
    this.closeTools();
    this.clearProposal();
    this.reloc = {
      source, pointer: null, startX: 0, startY: 0, moved: false, target: null, index: 0,
      targets: targets.map((element) => {
        const outline = document.createElement("div");
        outline.className = "drop";
        outline.setAttribute("aria-hidden", "true");
        this.root.prepend(outline);
        return { element, outline };
      }),
    };
    this.drawReloc();
    this.render();
    return true;
  }

  private startRelocate(event: PointerEvent): void {
    const source = this.selected;
    if (!this.active || this.saving || this.comparing || !source || this.reloc || this.drag || this.geometryDrag || event.button !== 0) return;
    if (!this.beginRelocate(source)) return;
    const reloc = this.reloc as Relocation | null;
    if (!reloc) return;
    reloc.pointer = event.pointerId;
    reloc.startX = event.clientX;
    reloc.startY = event.clientY;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.suppressDragClick = false;
  }

  private moveRelocate(event: PointerEvent): void {
    const reloc = this.reloc;
    if (!reloc || reloc.pointer !== event.pointerId) return;
    if (!reloc.moved && Math.hypot(event.clientX - reloc.startX, event.clientY - reloc.startY) < 6) return;
    reloc.moved = true;
    const ghost = this.element(".ghost");
    const rect = reloc.source.getBoundingClientRect();
    ghost.hidden = false;
    ghost.textContent = elementDescription(reloc.source);
    Object.assign(ghost.style, {
      left: event.clientX - 24 + "px", top: event.clientY - 14 + "px",
      width: Math.min(rect.width, 160) + "px", height: Math.min(rect.height, 56) + "px",
    });
    this.pointRelocate(event.clientX, event.clientY);
  }

  private finishRelocate(event: PointerEvent): void {
    const reloc = this.reloc;
    if (!reloc || reloc.pointer !== event.pointerId) return;
    reloc.pointer = null;
    const button = event.currentTarget as HTMLElement;
    if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId);
    this.element(".ghost").hidden = true;
    if (reloc.moved) {
      this.pointRelocate(event.clientX, event.clientY);
      this.commitRelocate();
    }
    // Without a drag the highlighted columns stay, and the next click picks one.
    this.render();
  }

  /** The smallest highlighted container under the pointer, and the child position it would get. */
  private pointRelocate(x: number, y: number): void {
    const reloc = this.reloc;
    if (!reloc) return;
    let best: HTMLElement | null = null;
    let area = Infinity;
    for (const { element } of reloc.targets) {
      const rect = element.getBoundingClientRect();
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom || rect.width * rect.height >= area) continue;
      best = element;
      area = rect.width * rect.height;
    }
    reloc.target = best;
    reloc.index = best ? insertionIndex(best, x, y) : 0;
    this.drawReloc();
  }

  private drawReloc(): void {
    const reloc = this.reloc;
    const line = this.element(".destination");
    if (!reloc) {
      line.hidden = true;
      return;
    }
    for (const { element, outline } of reloc.targets) {
      this.outline(outline, element.isConnected ? element.getBoundingClientRect() : undefined);
      outline.toggleAttribute("data-active", element === reloc.target);
    }
    const target = reloc.target;
    line.hidden = !target;
    if (!target) return;
    const children = pageChildren(target);
    const box = target.getBoundingClientRect();
    const next = children[reloc.index]?.getBoundingClientRect();
    const last = children.at(-1)?.getBoundingClientRect();
    const y = next ? next.top : last ? last.bottom : box.top + 4;
    Object.assign(line.style, { left: box.left + "px", top: Math.min(Math.max(y, box.top), box.bottom) - 2 + "px", width: box.width + "px", height: "4px" });
  }

  private commitRelocate(): void {
    const reloc = this.reloc;
    if (!reloc) return;
    const { source, target, index } = reloc;
    this.endRelocate();
    if (!target) {
      this.message = "Drop it on a highlighted column.";
      return;
    }
    this.recordRelocate(source, target, index);
  }

  private endRelocate(): void {
    const reloc = this.reloc;
    if (!reloc) return;
    this.reloc = null;
    for (const { outline } of reloc.targets) outline.remove();
    this.element(".destination").hidden = true;
    this.element(".ghost").hidden = true;
    const button = this.element(".relocate");
    for (const pointer of [reloc.pointer]) if (pointer !== null && button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer);
    this.drawSelection();
  }

  private recordRelocate(source: HTMLElement, container: HTMLElement, index: number): void {
    if (this.draft.length >= MAX_LAYOUT_EDITS) {
      this.message = "This layout already has the maximum number of edits.";
      return;
    }
    // Both anchors are taken before the move: a replay finds them on the page as the site made it.
    const sourceAnchor = anchorFor(source);
    const containerAnchor = anchorFor(container);
    if (!sourceAnchor || !containerAnchor) {
      this.message = "That column can’t be recognized on a later visit. Try another one.";
      return;
    }
    const applied = this.tryEdit({ kind: "relocate", source: sourceAnchor, container: containerAnchor, index });
    if (!applied) {
      this.message = "It does not fit there without breaking the page. Try another column.";
      return;
    }
    this.recordEdit(applied);
    this.revision++;
    this.picking = true;
    this.message = elementDescription(source) + " moved. Click another element to continue.";
  }

  private async save(): Promise<void> {
    if (this.saving || !this.active || !this.canSave()) return;
    if (this.comparing) {
      this.message = "Switch back to your draft before saving.";
      this.render();
      return;
    }
    if (this.proposal.length) {
      this.message = "Keep or revert the AI preview before saving.";
      this.render();
      return;
    }
    const nameInput = this.element<HTMLInputElement>(".save .name");
    const trimmedName = nameInput.value.trim();
    if (!trimmedName) {
      this.message = "Enter a layout name.";
      this.render();
      nameInput.focus();
      return;
    }
    const layout = readLayout({ version: 1, name: trimmedName, edits: this.draft });
    if (!layout) {
      this.message = "This layout could not be prepared for saving.";
      this.render();
      return;
    }
    // Editing a multi-page layout on another page may start with edits for elements absent here;
    // require every edit that was applied before save (or all edits for a new layout) to still apply.
    const expectedApplied = this.editing ? this.retained.length : this.draft.length;
    this.clearApplied();
    withAnchorCache(() => {
      try {
        layout.structure = pageStructure(layout.edits);
      } catch {
        // Structure is optional; keep saving.
      }
      // Taken from the unedited page, like the structure: after applyView the elements are where the user put them.
      const captured = captureLayoutFingerprints(layout.edits);
      if (captured) {
        layout.fingerprints = captured.fingerprints;
        layout.baseline = captured.baseline;
      }
      try {
        const earlySelectors = captureEarlySelectors(layout.edits);
        if (earlySelectors) layout.earlySelectors = earlySelectors;
      } catch {
        // Pre-paint CSS selectors are optional; keep saving.
      }
    });
    if (this.applyView() < expectedApplied) {
      this.message = "Some edited elements changed. Undo those edits before saving.";
      this.render();
      return;
    }
    this.saving = true;
    this.message = "Saving…";
    this.render();
    const url = location.href;
    const urlChanged = url !== this.lastUrl;
    this.lastUrl = url;
    try {
      const appliesTo = this.appliesTo();
      const description = readDescription(this.element<HTMLInputElement>(".save .description").value);
      const match = pageMatch(url, document);
      let timeout = 0;
      const result = await Promise.race([
        chrome.runtime.sendMessage({
          type: "ALTVIEW_AUTHORING_SAVE", url, layout, expected: this.baseSaved, appliesTo,
          description: description ?? "",
          match,
          ...(this.editing ? { id: this.editing.id } : {}),
        }) as Promise<{ ok?: boolean; reason?: string; id?: string } | undefined>,
        new Promise<never>((_, reject) => {
          timeout = window.setTimeout(() => reject(new Error("timeout")), 15_000);
        }),
      ]).finally(() => window.clearTimeout(timeout));
      if (url !== location.href) return;
      if (!result?.ok || !result.id) {
        this.message = result?.reason ?? "Could not save the layout.";
        return;
      }
      // Show the saved layout right away; the storage change then confirms it.
      const domain = normalizeSiteDomain(location.hostname);
      const site = layoutSiteUrl(url);
      if (urlChanged && typeof crypto?.subtle?.digest === "function") {
        try {
          this.key = await pageLayoutKey(url);
        } catch {
          // Keep existing key if hashing fails.
        }
      }
      if (domain && site && this.key) {
        const saved: LayoutEntry = {
          id: result.id, layout, url: site.href, domain, appliesTo, enabled: true, savedAt: Date.now(), pageKey: this.key,
          ...(this.editing?.legacyKey ? { legacyKey: this.editing.legacyKey } : {}),
          ...(description ? { description } : {}),
          ...(match ? { match } : {}),
        };
        this.entries = [...this.entries.filter((entry) => entry.id !== saved.id), saved];
        this.view = { choice: "custom", paused: false, layout: saved.id };
      }
      this.editing = null;
      // A saved view starts over: rebinds, repair budget and load history belonged to the old version.
      void this.heal.clearView(result.id, normalizeSiteDomain(location.hostname));
      this.cancel();
    } catch (error) {
      this.message = error instanceof Error && error.message === "timeout"
        ? "Saving timed out. Your draft is still open."
        : "Could not save the layout. Your draft is still open.";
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
