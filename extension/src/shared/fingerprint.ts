import { PAGE_KINDS, type PageKind } from "./page-kind";

/**
 * A readable description of an element, saved next to its hashed anchor. A hash can confirm an element
 * but cannot say what it was, so a broken anchor could never be found again; a fingerprint can.
 * `shape` and `box` need layout reads, so they are captured at save and used only when repairing.
 */
export interface ElementFingerprint {
  tag: string;
  role: string | null;
  landmark: { tag: string; role: string | null; id: string | null } | null;
  label: string;
  stableId: string | null;
  classes: string[];
  parent: { tag: string; id: string | null };
  siblings: { count: number; index: number };
  shape?: { links: number; images: number; headings: number; items: number };
  box?: { left: number; width: number; top: number; height: "s" | "m" | "l" | "xl" };
}

export interface PageBaseline {
  kind: PageKind;
  viewportWidth: number;
  outline: { tag: string; role: string | null; label: string }[];
}

export const DETECT_MATCH = 0.8;
export const DETECT_HARD = 0.5;
export const REPAIR_ACCEPT = 0.75;
export const REPAIR_LEAD = 0.15;
/**
 * A candidate that only partly resembles the saved element (a lost id and a new wrapper cost it a fair share of
 * its score) is still taken without the model when nothing else comes close: at least REPAIR_CLEAR, leading by
 * REPAIR_CLEAR_LEAD, and with a label matching the saved one by at least REPAIR_CLEAR_LABEL (never when the saved
 * label is empty), so a lone look-alike left behind after the real element was removed is not taken for it.
 */
export const REPAIR_CLEAR = 0.6;
export const REPAIR_CLEAR_LEAD = 0.3;
export const REPAIR_CLEAR_LABEL = 0.5;
/**
 * Without a saved label (Google's roles carry none: their text changes with every query), the clear path asks for
 * the classes to match instead: their Jaccard index at least REPAIR_CLEAR_CLASSES, never when the saved element had
 * no classes. A look-alike of other classes still goes to the model.
 */
export const REPAIR_CLEAR_CLASSES = 0.5;

export const MAX_FINGERPRINT_LABEL = 80;
export const MAX_FINGERPRINT_CLASSES = 5;
export const MAX_SHAPE_COUNT = 50;
export const MAX_OUTLINE_NODES = 40;

const MAX_NAME = 80;
const MAX_INDEX = 10_000;
const HEIGHTS = ["s", "m", "l", "xl"] as const;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function name(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_NAME;
}

function nameOrNull(value: unknown): value is string | null {
  return value === null || name(value);
}

function count(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max;
}

function readLandmark(value: unknown): ElementFingerprint["landmark"] | undefined {
  if (value === null) return null;
  const item = record(value);
  if (!item || !name(item.tag) || !nameOrNull(item.role) || !nameOrNull(item.id)) return undefined;
  return { tag: item.tag, role: item.role, id: item.id };
}

function readShape(value: unknown): ElementFingerprint["shape"] | undefined {
  const item = record(value);
  if (!item) return undefined;
  const { links, images, headings, items } = item;
  if (!count(links, MAX_SHAPE_COUNT) || !count(images, MAX_SHAPE_COUNT) || !count(headings, MAX_SHAPE_COUNT) ||
      !count(items, MAX_SHAPE_COUNT)) return undefined;
  return { links, images, headings, items };
}

function readBox(value: unknown): ElementFingerprint["box"] | undefined {
  const item = record(value);
  if (!item) return undefined;
  const { left, width, top, height } = item;
  const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  if (!finite(left) || !finite(width) || !finite(top) || left < 0 || left > 1 || width < 0 || width > 1 || top < 0 ||
      top > 1_000_000 || !HEIGHTS.includes(height as (typeof HEIGHTS)[number])) return undefined;
  return { left, width, top, height: height as (typeof HEIGHTS)[number] };
}

/** A fingerprint read from storage, or null when any part of it is malformed. */
export function readFingerprint(value: unknown): ElementFingerprint | null {
  const item = record(value);
  if (!item) return null;
  const { tag, role, label, stableId, classes, parent: parentValue, siblings: siblingsValue } = item;
  const parent = record(parentValue);
  const siblings = record(siblingsValue);
  const landmark = readLandmark(item.landmark);
  if (!name(tag) || !nameOrNull(role) || landmark === undefined || typeof label !== "string" ||
      label.length > MAX_FINGERPRINT_LABEL || !nameOrNull(stableId) || !Array.isArray(classes) ||
      classes.length > MAX_FINGERPRINT_CLASSES || !classes.every(name) ||
      !parent || !name(parent.tag) || !nameOrNull(parent.id) ||
      !siblings || !count(siblings.count, MAX_INDEX) || !count(siblings.index, MAX_INDEX)) return null;
  const fingerprint: ElementFingerprint = {
    tag, role, landmark, label, stableId, classes: [...classes],
    parent: { tag: parent.tag, id: parent.id }, siblings: { count: siblings.count, index: siblings.index },
  };
  if (item.shape !== undefined) {
    const shape = readShape(item.shape);
    if (!shape) return null;
    fingerprint.shape = shape;
  }
  if (item.box !== undefined) {
    const box = readBox(item.box);
    if (!box) return null;
    fingerprint.box = box;
  }
  return fingerprint;
}

export function readBaseline(value: unknown): PageBaseline | null {
  const item = record(value);
  if (!item) return null;
  const { kind, viewportWidth, outline } = item;
  if (!PAGE_KINDS.includes(kind as PageKind) || typeof viewportWidth !== "number" || !Number.isFinite(viewportWidth) ||
      viewportWidth <= 0 || viewportWidth > 20_000 || !Array.isArray(outline) || outline.length > MAX_OUTLINE_NODES) return null;
  const nodes: PageBaseline["outline"] = [];
  for (const entry of outline) {
    const node = record(entry);
    if (!node || !name(node.tag) || !nameOrNull(node.role) || typeof node.label !== "string" ||
        node.label.length > MAX_FINGERPRINT_LABEL) return null;
    nodes.push({ tag: node.tag, role: node.role, label: node.label });
  }
  return { kind: kind as PageKind, viewportWidth, outline: nodes };
}

// Weights: what the element is called and where it sits outweigh how it is built, because classes are
// the part sites rename most often.
const STRONG = 3;
const MEDIUM = 2;
const WEAK = 1;
// Position among siblings shifts whenever a feed gains an item, so it counts as little as classes.
const SIBLINGS_WEIGHT = 1;
const SHAPE_WEIGHT = 2;
const BOX_WEIGHT = 1;

/** Case, width and whitespace folded, so labels compare the same in any language. */
function normalizeLabel(label: string): string {
  return label.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function words(text: string): Set<string> {
  return new Set(text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  const total = a.size + b.size - shared;
  return total === 0 ? 1 : shared / total;
}

// Scripts written without spaces between words: one "word" can be a whole phrase.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const LONG_RUN = 5;

function needsBigrams(tokens: Set<string>): boolean {
  for (const token of tokens) if ([...token].length >= LONG_RUN && UNSPACED.test(token)) return true;
  return false;
}

/** Character pairs within each word; a one-character word stands as itself. */
function bigrams(tokens: Set<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const token of tokens) {
    const chars = [...token];
    const pairs = chars.length === 1 ? chars : chars.slice(1).map((char, index) => chars[index] + char);
    for (const pair of pairs) counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  return counts;
}

/** Sørensen-Dice rather than Jaccard: a label that only gains a suffix ("... 約100件") should still score high. */
function dice(a: Map<string, number>, b: Map<string, number>): number {
  let shared = 0;
  let sizeA = 0;
  let sizeB = 0;
  for (const [pair, n] of a) { sizeA += n; shared += Math.min(n, b.get(pair) ?? 0); }
  for (const n of b.values()) sizeB += n;
  return sizeA + sizeB === 0 ? 0 : (2 * shared) / (sizeA + sizeB);
}

export function labelScore(a: string, b: string): number {
  const x = normalizeLabel(a);
  const y = normalizeLabel(b);
  if (x === y) return 1;
  const wordsX = words(x);
  const wordsY = words(y);
  // Nothing but symbols or emoji on either side: only an exact match counts.
  if (wordsX.size === 0 || wordsY.size === 0) return 0;
  return needsBigrams(wordsX) || needsBigrams(wordsY) ? dice(bigrams(wordsX), bigrams(wordsY)) : jaccard(wordsX, wordsY);
}

/** Jaccard index of two class lists: 0 when either is empty. */
export function classScore(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0;
  return jaccard(new Set(a), new Set(b));
}

/** Closeness of two counts; inputs are clamped because the current side is not validated. */
function ratio(a: number, b: number): number {
  const low = Math.max(0, Math.min(a, b));
  const high = Math.max(0, a, b);
  return high === 0 ? 1 : low / high;
}

/** Closeness of two whole numbers (sibling count or index) on 0..1. */
function closeness(a: number, b: number): number {
  const x = Math.max(0, a);
  const y = Math.max(0, b);
  return 1 - Math.min(1, Math.abs(x - y) / Math.max(x, y, 1));
}

interface Part { weight: number; score: number }

/** Compares optional values: absent on both sides is left out, present on one side only is a miss. */
function compare<T>(a: T | null | undefined, b: T | null | undefined, weight: number, score: (a: T, b: T) => number,
    empty: (value: T) => boolean = () => false): Part | null {
  const missingA = a === null || a === undefined || empty(a);
  const missingB = b === null || b === undefined || empty(b);
  if (missingA && missingB) return null;
  return { weight, score: missingA || missingB ? 0 : score(a as T, b as T) };
}

const equal = (a: unknown, b: unknown): number => (a === b ? 1 : 0);

/** Two parents without ids say nothing about each other beyond their tag. */
function parentScore(a: ElementFingerprint["parent"], b: ElementFingerprint["parent"]): number {
  return a.id === null && b.id === null ? equal(a.tag, b.tag) : (equal(a.tag, b.tag) + equal(a.id, b.id)) / 2;
}

function shapeScore(a: NonNullable<ElementFingerprint["shape"]>, b: NonNullable<ElementFingerprint["shape"]>): number {
  return (ratio(a.links, b.links) + ratio(a.images, b.images) + ratio(a.headings, b.headings) + ratio(a.items, b.items)) / 4;
}

function boxScore(a: NonNullable<ElementFingerprint["box"]>, b: NonNullable<ElementFingerprint["box"]>): number {
  const near = (x: number, y: number) => Math.max(0, 1 - Math.abs(x - y) / 0.25);
  return (near(a.left, b.left) + near(a.width, b.width) + ratio(a.top, b.top) + equal(a.height, b.height)) / 4;
}

/** 0..1: how likely `current` is the element `saved` described. Detect mode never uses box or shape. */
export function similarity(saved: ElementFingerprint, current: ElementFingerprint, mode: "detect" | "repair"): number {
  const parts: (Part | null)[] = [
    compare(saved.stableId, current.stableId, STRONG, equal),
    compare(saved.label, current.label, STRONG, labelScore, (label) => label === ""),
    compare(saved.role, current.role, STRONG, equal),
    compare(saved.landmark, current.landmark, STRONG,
      (a, b) => (equal(a.tag, b.tag) + equal(a.role, b.role) + equal(a.id, b.id)) / 3),
    compare(saved.tag, current.tag, MEDIUM, equal),
    compare(saved.parent, current.parent, MEDIUM, parentScore),
    compare(saved.siblings, current.siblings, SIBLINGS_WEIGHT, (a, b) => (closeness(a.count, b.count) + closeness(a.index, b.index)) / 2),
    compare(new Set(saved.classes), new Set(current.classes), WEAK, jaccard, (set) => set.size === 0),
  ];
  if (mode === "repair") {
    parts.push(compare(saved.shape, current.shape, SHAPE_WEIGHT, shapeScore));
    parts.push(compare(saved.box, current.box, BOX_WEIGHT, boxScore));
  }
  let weight = 0;
  let total = 0;
  for (const part of parts) {
    if (!part) continue;
    weight += part.weight;
    total += part.weight * part.score;
  }
  return weight === 0 ? 0 : Math.min(1, Math.max(0, total / weight));
}
