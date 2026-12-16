import type { ElementFingerprint } from "../../shared/fingerprint";
import type { FailureKind, RoleLocator } from "../../shared/heal-store";
import { MAX_RELOCATE_INDEX } from "../../shared/layout-authoring";
import { stableId } from "../layout-dom";

/**
 * What the Google adapter assumes about Google's page, as named roles. Each role has today's selector as
 * its primary locator; a locator learned by self-healing replaces it when Google renames an element. The AI
 * Overview is not a role: whether a search has one varies by query, and google-search-safety.ts already
 * identifies it from several independent signals.
 */
export type GoogleRole = "resultsGrid" | "centerColumn" | "resultsList" | "resultItem" | "rightRail";

export const REQUIRED_ROLES: readonly GoogleRole[] = ["resultsGrid", "centerColumn", "resultsList", "resultItem"];
export const GOOGLE_ROLES: readonly GoogleRole[] = [...REQUIRED_ROLES, "rightRail"];

/** One organic result: the markup Google serves now, and the older `.g` that fixtures of supported pages still use. */
export const RESULT_ITEM_SELECTOR = ".tF2Cxc, [data-snc], .g";
/**
 * Results the item selector must find when the list shows at least this many blocks with result titles that it
 * does not account for. A page of few results (older markup often carries one or two) needs only one; a page with no result titles
 * at all (an images-and-answers page, or no matches) needs none, since then there is nothing to find.
 */
export const MIN_RESULT_ITEMS = 3;
/** A result's title: a linked h3. Counted to tell "Google has no results here" from "Google renamed its results". */
const RESULT_TITLE = "a[href] h3, h3 a[href]";
/** How #rcnt may be laid out for the adapter to arrange it: Google's page grid, or the flex and block layouts of older pages. */
const LAYOUT_DISPLAYS: readonly string[] = ["grid", "flex", "block"];

const PRIMARY_IDS: Record<Exclude<GoogleRole, "resultItem">, string> = {
  resultsGrid: "rcnt",
  centerColumn: "center_col",
  resultsList: "rso",
  rightRail: "rhs",
};
const PRIMARY_SELECTORS: Record<Exclude<GoogleRole, "resultItem">, string> = {
  resultsGrid: "#rcnt",
  centerColumn: "#center_col",
  resultsList: "#rso",
  rightRail: "#rhs",
};

const ELEMENT_ID = /^[A-Za-z][\w-]{0,63}$/;
// Elements visited when walking a path locator: keeps a corrupt or adversarial page cheap.
const MAX_WALK = 5_000;

const MAIN = { tag: "div", role: "main", id: null };

/**
 * What each role looked like on Google's page as served on 2026-12-15 (tests/fixtures/google-search-2026-12-15.html,
 * `captureFingerprint` with geometry; `box` from the live geometry recorded with it, 1665px wide). Labels are
 * left empty: on these containers they are the first result's title, which changes with every query. The
 * right rail is absent from that page; its entry comes from the older solar-panels fixture.
 */
export const GOOGLE_ROLE_FINGERPRINTS: Record<GoogleRole, ElementFingerprint> = {
  resultsGrid: {
    tag: "div", role: null, landmark: null, label: "", stableId: "rcnt", classes: ["NbTBrb", "YNk70c", "EjQTId", "uW3HW"],
    parent: { tag: "div", id: "cnt" }, siblings: { count: 1, index: 0 },
    shape: { links: 14, images: 3, headings: 10, items: 0 }, box: { left: 0, width: 1, top: 186, height: "xl" },
  },
  centerColumn: {
    tag: "div", role: null, landmark: MAIN, label: "", stableId: "center_col", classes: ["s6JM6d", "EYIWQc", "ufC5Cb", "ZPOWwb"],
    parent: { tag: "div", id: null }, siblings: { count: 2, index: 1 },
    shape: { links: 10, images: 0, headings: 9, items: 0 }, box: { left: 0.136, width: 0.425, top: 2210, height: "l" },
  },
  resultsList: {
    tag: "div", role: null, landmark: MAIN, label: "", stableId: "rso", classes: ["dURPMd"],
    parent: { tag: "div", id: null }, siblings: { count: 1, index: 0 },
    shape: { links: 8, images: 0, headings: 8, items: 0 }, box: { left: 0.136, width: 0.425, top: 2210, height: "l" },
  },
  resultItem: {
    tag: "div", role: null, landmark: MAIN, label: "", stableId: null, classes: ["tF2Cxc"],
    parent: { tag: "div", id: null }, siblings: { count: 1, index: 0 },
    shape: { links: 1, images: 0, headings: 1, items: 0 }, box: { left: 0.136, width: 0.425, top: 2210, height: "m" },
  },
  rightRail: {
    tag: "div", role: null, landmark: null, label: "", stableId: "rhs", classes: [],
    parent: { tag: "div", id: "rcnt" }, siblings: { count: 2, index: 1 },
    shape: { links: 0, images: 0, headings: 1, items: 0 }, box: { left: 0.6, width: 0.26, top: 186, height: "l" },
  },
};

/** The landmark a path locator counts under: the element with that id, or the body when it has none. */
function pathRoot(doc: Document, landmarkId: string | null): Element | null {
  if (landmarkId === null) return doc.body;
  return ELEMENT_ID.test(landmarkId) ? doc.getElementById(landmarkId) : null;
}

/** The `nth` element named `tag` under the root, in document order. It compares names; no stored text reaches a selector. */
function walkPath(doc: Document, locator: Extract<RoleLocator, { kind: "path" }>): HTMLElement | null {
  const root = pathRoot(doc, locator.landmarkId);
  if (!root) return null;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let seen = 0;
  let visited = 0;
  for (let node = walker.nextNode(); node && visited < MAX_WALK; node = walker.nextNode(), visited++) {
    if ((node as Element).localName !== locator.tag) continue;
    if (seen === locator.nth) return node instanceof HTMLElement ? node : null;
    seen++;
  }
  return null;
}

function locate(doc: Document, locator: RoleLocator): HTMLElement | null {
  if (locator.kind === "id") {
    if (!ELEMENT_ID.test(locator.id)) return null;
    const element = doc.getElementById(locator.id);
    return element instanceof HTMLElement ? element : null;
  }
  return walkPath(doc, locator);
}

/** Elements of the same tag and the same class list as `item` under its nearest element with a stable id: its fellow results. */
function fellowItems(item: HTMLElement): HTMLElement[] {
  const root = item.parentElement ? closestWithId(item.parentElement) ?? item.ownerDocument.body : item.ownerDocument.body;
  if (!item.className) return [item];
  const out: HTMLElement[] = [];
  const walker = item.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let visited = 0;
  for (let node = walker.nextNode(); node && visited < MAX_WALK; node = walker.nextNode(), visited++) {
    if (node instanceof HTMLElement && node.localName === item.localName && node.className === item.className) out.push(node);
  }
  return out.includes(item) ? out : [item, ...out];
}

/**
 * The elements a role resolves to now. A learned locator, when given, replaces the primary selector. Every role
 * resolves to at most one element except `resultItem`, which resolves to all results. Stored values are only
 * ever compared with ids and tag names; they never reach `querySelector`.
 */
export function resolveRole(doc: Document, role: GoogleRole, learned?: RoleLocator): HTMLElement[] {
  if (learned) {
    const element = locate(doc, learned);
    if (!element) return [];
    return role === "resultItem" ? fellowItems(element) : [element];
  }
  if (role === "resultItem") return Array.from(doc.querySelectorAll<HTMLElement>(RESULT_ITEM_SELECTOR));
  // getElementById finds the first of duplicates; querySelectorAll counts them, so a duplicated id reads as ambiguous.
  if (!doc.getElementById(PRIMARY_IDS[role])) return [];
  return Array.from(doc.querySelectorAll<HTMLElement>(PRIMARY_SELECTORS[role]));
}

/** The first element of a role, read the cheap way when there is no learned locator. */
export function roleElement(doc: Document, role: GoogleRole, learned?: RoleLocator): HTMLElement | null {
  if (!learned && role !== "resultItem") {
    const element = doc.getElementById(PRIMARY_IDS[role]);
    return element instanceof HTMLElement ? element : null;
  }
  return resolveRole(doc, role, learned)[0] ?? null;
}

export type BaselineResult =
  | { ok: true; elements: Partial<Record<GoogleRole, HTMLElement>> }
  | { ok: false; role: GoogleRole; failure: FailureKind };

export interface RoleFailure {
  role: GoogleRole;
  failure: FailureKind;
}

function hasTitles(root: Element): boolean {
  return root.querySelector(RESULT_TITLE) !== null;
}

/**
 * Blocks of the list (its children) that show a result title but hold no found item and sit in none: what the
 * item selector failed to account for. A module of several titles (a video carousel) counts once.
 */
function unmatchedBlocks(list: Element, items: HTMLElement[]): number {
  let count = 0;
  for (const block of Array.from(list.children)) {
    if (!hasTitles(block) && !block.matches(RESULT_TITLE)) continue;
    if (items.some((item) => block.contains(item) || item.contains(block))) continue;
    count++;
  }
  return count;
}

export interface BaselineAssessment {
  failures: RoleFailure[];
  elements: Partial<Record<GoogleRole, HTMLElement>>;
}

/**
 * Judges every role. A role that does not resolve is drift only when the page shows the content it should hold:
 * a page without #rso and without result titles is a page with no results, not a renamed list, and is left alone.
 */
function judgeAll(doc: Document, learned: Partial<Record<GoogleRole, RoleLocator>>, stopAtFirst: boolean): BaselineAssessment {
  const failures: RoleFailure[] = [];
  const elements: Partial<Record<GoogleRole, HTMLElement>> = {};
  const fail = (role: GoogleRole, failure: FailureKind) => { failures.push({ role, failure }); return stopAtFirst; };

  const grid = resolveRole(doc, "resultsGrid", learned.resultsGrid);
  if (grid.length !== 1) { if (fail("resultsGrid", grid.length ? "ambiguous" : "missing")) return { failures, elements }; }
  else {
    const view = doc.defaultView;
    const display = view && typeof view.getComputedStyle === "function" ? view.getComputedStyle(grid[0]!).display : "block";
    if (!LAYOUT_DISPLAYS.includes(display)) { if (fail("resultsGrid", "changed")) return { failures, elements }; }
    else elements.resultsGrid = grid[0];
  }

  const center = resolveRole(doc, "centerColumn", learned.centerColumn);
  if (center.length !== 1) { if (fail("centerColumn", center.length ? "ambiguous" : "missing")) return { failures, elements }; }
  else elements.centerColumn = center[0];

  const list = resolveRole(doc, "resultsList", learned.resultsList);
  if (list.length > 1) { if (fail("resultsList", "ambiguous")) return { failures, elements }; }
  else if (list.length === 0) {
    const scope = elements.centerColumn ?? elements.resultsGrid;
    if (scope && hasTitles(scope) && fail("resultsList", "missing")) return { failures, elements };
  } else {
    elements.resultsList = list[0];
    const items = resolveRole(doc, "resultItem", learned.resultItem).filter((item) => list[0]!.contains(item));
    const unmatched = unmatchedBlocks(list[0]!, items);
    if ((items.length === 0 && unmatched > 0) || (items.length < MIN_RESULT_ITEMS && unmatched >= MIN_RESULT_ITEMS)) {
      if (fail("resultItem", "missing")) return { failures, elements };
    } else if (items.length) elements.resultItem = items[0];
  }

  const rail = resolveRole(doc, "rightRail", learned.rightRail);
  if (rail.length === 1) elements.rightRail = rail[0];
  return { failures, elements };
}

/** Every required role that does not resolve as the adapter needs it (in REQUIRED_ROLES order), and the elements of those that do. */
export function assessBaseline(doc: Document, learned: Partial<Record<GoogleRole, RoleLocator>>): BaselineAssessment {
  return judgeAll(doc, learned, false);
}

/**
 * Whether Google's page still has what the adapter relies on. Any required role that is missing, ambiguous or
 * changed is drift, and the adapter then leaves the page as Google made it. The optional right rail never fails.
 */
export function checkBaseline(doc: Document, learned: Partial<Record<GoogleRole, RoleLocator>>): BaselineResult {
  const { failures, elements } = judgeAll(doc, learned, true);
  return failures.length ? { ok: false, ...failures[0]! } : { ok: true, elements };
}

function closestWithId(element: Element): Element | null {
  for (let node: Element | null = element; node; node = node.parentElement) {
    const id = stableId(node);
    if (id && ELEMENT_ID.test(id)) return node;
  }
  return null;
}

/**
 * A locator for an element chosen by repair: its id when that is stable, else its tag and position among
 * same-tag elements under the nearest ancestor with a stable id. Null when the result would not point back
 * at exactly this element.
 */
export function roleLocatorFor(element: HTMLElement): RoleLocator | null {
  const doc = element.ownerDocument;
  const id = stableId(element);
  if (id && ELEMENT_ID.test(id)) {
    const byId: RoleLocator = { kind: "id", id };
    const sameId = Array.from(doc.querySelectorAll("[id]")).filter((node) => node.id === id).length;
    return sameId === 1 && locate(doc, byId) === element ? byId : null;
  }
  const landmark = element.parentElement ? closestWithId(element.parentElement) : null;
  const landmarkId = landmark ? landmark.id : null;
  const root = pathRoot(doc, landmarkId);
  if (!root || !root.contains(element) || root === element) return null;
  const tag = element.localName;
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(tag)) return null;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let nth = 0;
  let visited = 0;
  for (let node = walker.nextNode(); node && visited < MAX_WALK; node = walker.nextNode(), visited++) {
    if (node === element) break;
    if ((node as Element).localName === tag) nth++;
  }
  if (nth > MAX_RELOCATE_INDEX) return null;
  const path: RoleLocator = { kind: "path", tag, landmarkId, nth };
  return walkPath(doc, path) === element ? path : null;
}
