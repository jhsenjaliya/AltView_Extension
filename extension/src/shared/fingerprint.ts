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
const SHAPE_WEIGHT = 2;
const BOX_WEIGHT = 1;

/** Case, width and whitespace folded, so labels compare the same in any language. */
function normalizeLabel(label: string): string {
  return label.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function words(text: string): Set<string> {
  return new Set(text.match(/[\p{L}\p{N}]+/gu) ?? []);
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  const total = a.size + b.size - shared;
  return total === 0 ? 1 : shared / total;
}

function labelScore(a: string, b: string): number {
  const x = normalizeLabel(a);
  const y = normalizeLabel(b);
  return x === y ? 1 : jaccard(words(x), words(y));
}

function ratio(a: number, b: number): number {
  const high = Math.max(a, b);
  return high === 0 ? 1 : Math.min(a, b) / high;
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
    compare(saved.parent, current.parent, MEDIUM, (a, b) => (equal(a.tag, b.tag) + equal(a.id, b.id)) / 2),
    compare(saved.siblings, current.siblings, MEDIUM, (a, b) => (equal(a.count, b.count) + equal(a.index, b.index)) / 2),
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
  return weight === 0 ? 0 : total / weight;
}
