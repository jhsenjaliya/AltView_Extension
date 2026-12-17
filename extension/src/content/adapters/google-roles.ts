import type { ElementFingerprint } from "../../shared/fingerprint";
import { MAX_PATH_STEPS, type FailureKind, type RoleLocator } from "../../shared/heal-store";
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
// Elements visited when gathering a learned result's fellows: keeps a corrupt or adversarial page cheap.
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

/** The landmark a path locator starts from: the element with that id, or the body when it has none. */
function pathRoot(doc: Document, landmarkId: string | null): Element | null {
  if (landmarkId === null) return doc.body;
  return ELEMENT_ID.test(landmarkId) ? doc.getElementById(landmarkId) : null;
}

/** The nth direct child of `parent` named `tag`. It compares names; no stored text reaches a selector. */
function childByTag(parent: Element, tag: string, nth: number): Element | null {
  let seen = 0;
  for (const child of Array.from(parent.children)) {
    if (child.localName !== tag) continue;
    if (seen === nth) return child;
    seen++;
  }
  return null;
}

/** Follows the child path from the landmark: each step picks the nth direct child with that tag. */
function walkPath(doc: Document, locator: Extract<RoleLocator, { kind: "path" }>): HTMLElement | null {
  let node = pathRoot(doc, locator.landmarkId);
  for (const step of [...(locator.via ?? []), { tag: locator.tag, nth: locator.nth }]) {
    if (!node) return null;
    node = childByTag(node, step.tag, step.nth);
  }
  return node instanceof HTMLElement ? node : null;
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

/** The elements the primary selector finds: today's selector, or for #ids every element carrying that id. */
function primaryElements(doc: Document, role: GoogleRole): HTMLElement[] {
  if (role === "resultItem") return Array.from(doc.querySelectorAll<HTMLElement>(RESULT_ITEM_SELECTOR));
  // getElementById finds the first of duplicates; querySelectorAll counts them, so a duplicated id reads as ambiguous.
  if (!doc.getElementById(PRIMARY_IDS[role])) return [];
  return Array.from(doc.querySelectorAll<HTMLElement>(PRIMARY_SELECTORS[role]));
}

function learnedElements(doc: Document, role: GoogleRole, learned: RoleLocator): HTMLElement[] {
  const element = locate(doc, learned);
  if (!element) return [];
  return role === "resultItem" ? fellowItems(element) : [element];
}

/**
 * The elements a role resolves to now: the primary selector while it finds anything, else the learned locator.
 * (`checkBaseline` goes further: it falls back to the learned locator whenever the primary does not hold.) Every
 * role resolves to at most one element except `resultItem`, which resolves to all results. Stored values are
 * only ever compared with ids and tag names; they never reach `querySelector`.
 */
export function resolveRole(doc: Document, role: GoogleRole, learned?: RoleLocator): HTMLElement[] {
  const primary = primaryElements(doc, role);
  return primary.length || !learned ? primary : learnedElements(doc, role, learned);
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
  /** Roles whose element came from a learned locator because the primary selector did not hold. */
  learnedRoles: GoogleRole[];
}

function inside(outer: Element | undefined, inner: Element | undefined): boolean {
  return Boolean(outer && inner && outer !== inner && outer.contains(inner));
}

/**
 * Judges every role, each against the role that holds it. The primary selector is tried first; a learned
 * locator is used only when the primary does not hold, and only if it holds itself. A role that does not resolve
 * is drift only when the page shows what it should hold: a page without #rso and without result titles is a
 * page with no results, not a renamed list, and is left alone.
 */
function judgeAll(doc: Document, learned: Partial<Record<GoogleRole, RoleLocator>>, stopAtFirst: boolean): BaselineAssessment {
  const failures: RoleFailure[] = [];
  const elements: Partial<Record<GoogleRole, HTMLElement>> = {};
  const learnedRoles: GoogleRole[] = [];
  const done = () => ({ failures, elements, learnedRoles });

  /**
   * Primary first; then the learned locator; the primary's failure is reported when neither holds. `judge` is told
   * which it is judging: a learned element has to prove more than Google's own selector does.
   */
  const pick = (role: GoogleRole, judge: (found: HTMLElement[], isLearned: boolean) => FailureKind | null): HTMLElement[] | FailureKind => {
    const primary = primaryElements(doc, role);
    const failure = judge(primary, false);
    if (!failure) return primary;
    const locator = learned[role];
    if (locator) {
      const found = learnedElements(doc, role, locator);
      if (found.length && !judge(found, true)) {
        learnedRoles.push(role);
        return found;
      }
    }
    return failure;
  };
  const one = (found: HTMLElement[]): FailureKind | null => found.length === 0 ? "missing" : found.length > 1 ? "ambiguous" : null;

  const center = pick("centerColumn", one);
  const grid = pick("resultsGrid", (found) => {
    const failure = one(found);
    if (failure) return failure;
    const view = doc.defaultView;
    const display = view && typeof view.getComputedStyle === "function" ? view.getComputedStyle(found[0]!).display : "block";
    if (!LAYOUT_DISPLAYS.includes(display)) return "changed";
    // The grid must hold the results column.
    return typeof center === "string" || inside(found[0], center[0]) ? null : "changed";
  });
  if (typeof grid === "string") { failures.push({ role: "resultsGrid", failure: grid }); if (stopAtFirst) return done(); }
  else elements.resultsGrid = grid[0];
  if (typeof center === "string") { failures.push({ role: "centerColumn", failure: center }); if (stopAtFirst) return done(); }
  else elements.centerColumn = center[0];

  const column = elements.centerColumn;
  const columnHasTitles = (column ?? elements.resultsGrid) ? hasTitles((column ?? elements.resultsGrid)!) : false;
  const columnItems = column ? Array.from(column.querySelectorAll<HTMLElement>(RESULT_ITEM_SELECTOR)) : [];
  const list = pick("resultsList", (found, isLearned) => {
    const failure = one(found);
    if (failure) return failure;
    const candidate = found[0]!;
    if (column && !inside(column, candidate)) return "changed";
    // Google's own #rso is trusted as the list: the column may also hold stray result blocks (#botstuff) or
    // titles elsewhere. A learned element must show it holds the results: it has titles when the column has
    // them, and no result item of the column lies outside it.
    if (!isLearned) return null;
    if (columnHasTitles && !hasTitles(candidate)) return "changed";
    if (columnItems.some((item) => !inside(candidate, item) && !item.contains(candidate) && candidate !== item)) return "changed";
    return null;
  });
  if (typeof list === "string") {
    // No list and nothing a list would hold: a page without results.
    const noResults = list === "missing" && !columnHasTitles;
    if (!noResults) { failures.push({ role: "resultsList", failure: list }); if (stopAtFirst) return done(); }
  } else {
    const listElement = list[0]!;
    elements.resultsList = listElement;
    const items = pick("resultItem", (found) => {
      const held = found.filter((item) => inside(listElement, item));
      const unmatched = unmatchedBlocks(listElement, held);
      return (held.length === 0 && unmatched > 0) || (held.length < MIN_RESULT_ITEMS && unmatched >= MIN_RESULT_ITEMS) ? "missing" : null;
    });
    if (typeof items === "string") { failures.push({ role: "resultItem", failure: items }); if (stopAtFirst) return done(); }
    else {
      const held = items.filter((item) => inside(listElement, item));
      if (held.length) elements.resultItem = held[0];
    }
  }

  // Optional: a right rail is used only inside the grid.
  const rail = primaryElements(doc, "rightRail");
  const railLearned = learned.rightRail ? learnedElements(doc, "rightRail", learned.rightRail) : [];
  const railFound = rail.length ? rail : railLearned;
  if (railFound.length === 1 && (!elements.resultsGrid || inside(elements.resultsGrid, railFound[0]))) {
    elements.rightRail = railFound[0];
    if (!rail.length) learnedRoles.push("rightRail");
  }
  return done();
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
  // Failures are reported in REQUIRED_ROLES order whatever order they were judged in.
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
 * A locator for an element chosen by repair: its id when that is stable and unique, else its child path from the
 * nearest ancestor with a stable id (at each step, the tag and position among same-tag direct children), which
 * content elsewhere on the page cannot shift. Null when the result would not point back at exactly this element.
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
  const steps: { tag: string; nth: number }[] = [];
  for (let node: Element = element; node !== root; node = node.parentElement!) {
    const parent = node.parentElement;
    if (!parent) return null;
    const tag = node.localName;
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(tag)) return null;
    const nth = Array.from(parent.children).filter((child) => child.localName === tag).indexOf(node);
    if (nth < 0 || nth > MAX_RELOCATE_INDEX) return null;
    steps.unshift({ tag, nth });
  }
  if (!steps.length || steps.length > MAX_PATH_STEPS + 1) return null;
  const last = steps.pop()!;
  const path: RoleLocator = { kind: "path", tag: last.tag, landmarkId, nth: last.nth };
  if (steps.length) path.via = steps;
  return walkPath(doc, path) === element ? path : null;
}
