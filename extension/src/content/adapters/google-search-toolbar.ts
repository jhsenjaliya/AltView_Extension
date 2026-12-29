interface Control {
  order: number;
  position: () => void;
}

const toolbars = new WeakMap<Document, {
  element: HTMLDivElement;
  controls: Map<HTMLElement, Control>;
  position: () => void;
  destroy: () => void;
}>();

const navigation = "#top_nav, #hdtb, #hdtb-tls, .crJ18e, .IUQgvd, #hdtb-msb, [role='tablist']";
const controls = '[role="tab"], [aria-current="page"], .hdtb-mitem, [role="link"], a, button, [role="button"]';
const TOP_BAR_EXCLUDED = "#rcnt, #center_col, #rso, #rhs, #botstuff";

export interface GoogleToolbarTabStyle {
  isDark: boolean;
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  color: string;
  hoverColor: string;
  hoverBg: string;
  panelBg: string;
  panelBorder: string;
  panelText: string;
}

const activeToolbarPopups = new WeakMap<Document, () => void>();

/** Close any other open toolbar dropdown in this document before opening a new one. */
export function registerOpenGoogleToolbarPopup(doc: Document, close: () => void): void {
  const previous = activeToolbarPopups.get(doc);
  if (previous && previous !== close) {
    activeToolbarPopups.delete(doc);
    previous();
  }
  activeToolbarPopups.set(doc, close);
}

/** Clear the active toolbar popup slot when its dropdown closes. */
export function clearOpenGoogleToolbarPopup(doc: Document, close: () => void): void {
  if (activeToolbarPopups.get(doc) === close) {
    activeToolbarPopups.delete(doc);
  }
}

function toolbarLayout(doc: Document) {
  const rows = Array.from(doc.querySelectorAll<HTMLElement>(navigation)).filter((row) => !row.closest(TOP_BAR_EXCLUDED));
  if (!rows.length) {
    rows.push(...Array.from(doc.querySelectorAll<HTMLElement>('[role="navigation"], header')).filter((row) => !row.closest(TOP_BAR_EXCLUDED)));
  }
  const items = [...new Set(rows.flatMap((row) => [
    ...(row.matches(controls) ? [row] : []), ...Array.from(row.querySelectorAll<HTMLElement>(controls)),
  ]))].filter((item) => !item.closest("#myspace-google-search-options"));
  const bounds = items.map((item) => item.getBoundingClientRect()).filter((rect) => rect.width > 0 && rect.height > 0);
  // Native wrappers may have zero height while their positioned tabs are visible.
  const row = bounds[0] ?? rows.map((node) => node.getBoundingClientRect()).find((rect) => rect.width > 0 && rect.height > 0);
  if (!row) return { rows, items, middle: undefined, available: 0, bounds };
  const middle = row.top + row.height / 2;
  const right = Math.max(0, ...bounds.filter((rect) => Math.abs(rect.top + rect.height / 2 - middle) < Math.max(8, row.height / 2)).map((rect) => rect.right));
  return { rows, items, middle, available: Math.max(0, (doc.defaultView?.innerWidth ?? 1024) - 24 - (right ? right + 16 : 24)), bounds };
}

/** Sample Google's native tab styling so injected toolbar buttons blend into the tab row. */
export function googleToolbarTabStyle(doc: Document): GoogleToolbarTabStyle {
  const win = doc.defaultView;
  const bodyStyle = doc.body && win ? win.getComputedStyle(doc.body) : null;
  const bg = bodyStyle?.backgroundColor || "";
  const isDark =
    doc.documentElement.getAttribute("data-darkmode") === "true" ||
    doc.body?.getAttribute("data-darkmode") === "true" ||
    bg === "rgb(32, 33, 36)" ||
    bg === "#202124" ||
    bg.includes("32, 33, 36") ||
    bg.includes("20, 21, 24");
  const { items } = toolbarLayout(doc);
  const unselected = items.find((item) =>
    item.getAttribute("aria-selected") !== "true" &&
    item.getAttribute("aria-current") !== "page",
  ) ?? items[0];
  const tabStyle = unselected && win ? win.getComputedStyle(unselected) : null;
  const fontFamily = tabStyle?.fontFamily?.trim() || '"Google Sans", Arial, sans-serif';
  const fontSize = tabStyle?.fontSize && tabStyle.fontSize !== "16px" ? tabStyle.fontSize : "14px";
  const fontWeight = tabStyle?.fontWeight && tabStyle.fontWeight !== "400" ? tabStyle.fontWeight : "500";
  const rawTabColor = tabStyle?.color?.trim() || "";
  const isGenericColor =
    !rawTabColor ||
    rawTabColor === "rgb(0, 0, 0)" ||
    rawTabColor === "CanvasText" ||
    rawTabColor === bodyStyle?.color;
  const color = !isGenericColor ? rawTabColor : (isDark ? "#bdc1c6" : "#5f6368");
  const hoverColor = isDark ? "#e8eaed" : "#202124";
  const hoverBg = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(60, 64, 67, 0.08)";
  const panelBg = isDark ? "#303134" : (bg && bg !== "rgba(0, 0, 0, 0)" ? bg : "Canvas");
  const panelBorder = isDark ? "#5f6368" : "#dadce0";
  const panelText = isDark ? "#e8eaed" : (bodyStyle?.color || "CanvasText");
  return { isDark, fontFamily, fontSize, fontWeight, color, hoverColor, hoverBg, panelBg, panelBorder, panelText };
}

/** The rendered toolbar and the native navigation targets it must not cover. */
export function googleToolbarBoxes(doc: Document): { control: DOMRect | null; navigation: DOMRect[] } {
  const toolbar = toolbars.get(doc);
  if (!toolbar || toolbar.element.style.visibility !== "visible") return { control: null, navigation: [] };
  return { control: toolbar.element.getBoundingClientRect(), navigation: toolbarLayout(doc).bounds };
}

export function canPlaceGoogleToolbar(doc: Document): boolean {
  if (!doc.body) return false;
  const layout = toolbarLayout(doc);
  // Unmeasured documents can be probed again as their navigation renders.
  return layout.middle === undefined ? doc.body.getBoundingClientRect().width === 0 : layout.available >= 88;
}

export const GOOGLE_TOOLBAR_ARROW_HTML =
  '<span class="FXBAof M5dSnd z1asCe" style="display:inline-block;height:16px;line-height:16px;width:16px;flex-shrink:0"><svg focusable="false" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960" style="display:block;height:100%;width:100%;fill:currentColor"><path d="M480-360L280-560H680L480-360Z"></path></svg></span>';

function parseZIndex(win: Window | null, el: Element | null): number {
  if (!win || !el) return 0;
  const z = Number.parseInt(win.getComputedStyle(el).zIndex, 10);
  return Number.isFinite(z) ? z : 0;
}

function toolbarZIndex(doc: Document, rows: HTMLElement[]): string {
  const win = doc.defaultView;
  let navZ = 0;
  for (const row of rows) {
    let cur: HTMLElement | null = row;
    while (cur && cur !== doc.body && cur !== doc.documentElement) {
      navZ = Math.max(navZ, parseZIndex(win, cur));
      cur = cur.parentElement;
    }
  }
  const headerZ = parseZIndex(win, doc.getElementById("searchform"));
  const minZ = Math.max(127, navZ + 1);
  return String(headerZ > navZ + 1 ? Math.min(minZ, headerZ - 1) : minZ);
}

/** Share Google's unused Tools-row space without reparenting its native navigation. */
export function attachGoogleToolbarControl(doc: Document, host: HTMLElement, order: number, position = () => {}): () => void {
  let toolbar = toolbars.get(doc);
  if (!toolbar) {
    const element = doc.createElement("div");
    element.id = "myspace-google-search-options";
    element.setAttribute("data-myspace-managed", "true");
    element.setAttribute("role", "group");
    element.setAttribute("aria-label", "Search result options");
    element.style.cssText = "position:absolute;right:24px;display:flex;align-items:center;gap:4px;max-width:calc(100vw - 48px);overflow-x:auto;scrollbar-width:thin;white-space:nowrap;z-index:127;visibility:hidden;";
    const controls = new Map<HTMLElement, Control>();
    const win = doc.defaultView;
    const observed = new Set<Element>();
    let frame: number | null = null;
    let pendingUpdate = false;
    let pendingFull = false;
    let cachedZIndex = "127";
    const runUpdate = (full: boolean) => {
      const { rows, middle, available } = toolbarLayout(doc);
      if (full) {
        const grids = Array.from(doc.querySelectorAll<HTMLElement>(".YNk70c"));
        for (const node of [...rows, ...grids, doc.body, element]) {
          if (!observed.has(node)) {
            observed.add(node);
            observer?.observe(node);
            if (rows.includes(node as HTMLElement) || grids.includes(node as HTMLElement)) {
              mutation?.observe(node, {
                childList: true,
                subtree: rows.includes(node as HTMLElement),
                characterData: true,
                attributes: true,
                attributeFilter: ["class", "style"],
              });
            }
          }
        }
      }
      if (middle === undefined) {
        if (element.style.visibility !== "hidden") element.style.visibility = "hidden";
        return;
      }
      // Batch all layout reads before any style writes to avoid forced synchronous layouts.
      const parent = element.offsetParent as HTMLElement | null;
      const isRoot =
        !parent ||
        parent === doc.documentElement ||
        (parent === doc.body && win?.getComputedStyle(parent).position === "static");
      const origin = parent?.getBoundingClientRect();
      const elementHeight = element.getBoundingClientRect().height;
      if (full) cachedZIndex = toolbarZIndex(doc, rows);

      const y = isRoot
        ? -(win?.scrollY ?? 0)
        : (origin?.top ?? 0) + (parent?.clientTop ?? 0) - (parent?.scrollTop ?? 0);
      const docMiddle = middle - y;
      const nextMaxWidth = `${available}px`;
      const nextTop = `${docMiddle - elementHeight / 2}px`;
      const nextVisibility = docMiddle > 0 && available >= 88 ? "visible" : "hidden";

      if (element.style.maxWidth !== nextMaxWidth) element.style.maxWidth = nextMaxWidth;
      if (element.style.zIndex !== cachedZIndex) element.style.zIndex = cachedZIndex;
      if (element.style.top !== nextTop) element.style.top = nextTop;
      if (element.style.visibility !== nextVisibility) element.style.visibility = nextVisibility;
      for (const control of controls.values()) control.position();
      mutation?.takeRecords();
    };
    // Leading + trailing rAF throttle for scroll/observer bursts; resize runs immediately.
    const scheduleUpdate = (full: boolean) => {
      if (typeof win?.requestAnimationFrame !== "function") {
        runUpdate(full);
        return;
      }
      if (frame === null) {
        runUpdate(full);
        frame = win.requestAnimationFrame(() => {
          frame = null;
          if (pendingUpdate) {
            const runFull = pendingFull;
            pendingUpdate = false;
            pendingFull = false;
            runUpdate(runFull);
          }
        });
      } else {
        pendingUpdate = true;
        if (full) pendingFull = true;
      }
    };
    const updateImmediate = () => {
      if (frame !== null) {
        win?.cancelAnimationFrame?.(frame);
        frame = null;
      }
      pendingUpdate = false;
      pendingFull = false;
      runUpdate(true);
    };
    const updateFull = () => scheduleUpdate(true);
    const updateScroll = () => scheduleUpdate(false);
    const observer = typeof win?.ResizeObserver === "function" ? new win.ResizeObserver(updateFull) : null;
    if (!doc.body) return () => {};
    doc.body.appendChild(element);
    win?.addEventListener("resize", updateImmediate, { passive: true });
    win?.addEventListener("scroll", updateScroll, { passive: true });
    const mutation = typeof win?.MutationObserver === "function" ? new win.MutationObserver(updateFull) : null;
    mutation?.observe(doc.body, { childList: true });
    toolbar = { element, controls, position: updateImmediate, destroy: () => {
      if (frame !== null) win?.cancelAnimationFrame?.(frame);
      frame = null;
      pendingUpdate = false;
      pendingFull = false;
      observer?.disconnect();
      mutation?.disconnect();
      win?.removeEventListener("resize", updateImmediate);
      win?.removeEventListener("scroll", updateScroll);
      element.remove();
      toolbars.delete(doc);
    } };
    toolbars.set(doc, toolbar);
  }
  host.style.cssText = "display:inline-flex;align-items:center;flex:0 0 auto;";
  toolbar.controls.set(host, { order, position });
  const next = Array.from(toolbar.controls).filter(([node, control]) => node !== host && control.order > order)
    .sort(([, a], [, b]) => a.order - b.order)[0]?.[0];
  toolbar.element.insertBefore(host, next ?? null);
  toolbar.position();
  let attached = true;
  return () => {
    if (!attached) return;
    attached = false;
    toolbar.controls.delete(host);
    host.remove();
    if (!toolbar.controls.size) toolbar.destroy();
    else toolbar.position();
  };
}
