import { readFingerprint, type ElementFingerprint } from "./fingerprint";
import { anchor as isLayoutAnchor, MAX_RELOCATE_INDEX, type LayoutAnchor } from "./layout-authoring";
import type { AppliesTo } from "./layout-store";
import type { PageKind } from "./page-kind";

/**
 * Per-site state for repairing saved views after a site changes: learned re-pointings (rebinds), the
 * repair budget, and the load history that says which elements a page shape normally has. Every
 * function is pure and returns new objects; callers re-read storage before each write so that two tabs
 * of one site do not spend the budget twice.
 */
export type RoleLocator =
  | { kind: "id"; id: string }
  | { kind: "path"; tag: string; landmarkId: string | null; nth: number };

export type FailureKind = "missing" | "ambiguous" | "changed";

export interface Rebind {
  target: LayoutAnchor | RoleLocator;
  fingerprint: ElementFingerprint;
  state: "pending" | "confirmed";
}

export interface ShapeState {
  rebinds: Record<string, Rebind>;
  /** Attempts started in this episode (first attempt after drift until a rebind is confirmed or repair is given up). */
  attempts: number;
  failedAttempts: number;
  /** Model calls spent in this episode. */
  modelCalls: number;
  lastAttempt: number;
  givenUpAt?: number;
  givenUpVersion?: string;
  lastFailure?: { kind: FailureKind; at: number };
  /** Soft-drift fingerprints, compared instead of the saved one on later loads of this shape. */
  overrides: Record<string, ElementFingerprint>;
  /** Per anchor, the last HIT_WINDOW loads: 1 = resolved. */
  hits: Record<string, number[]>;
}

export interface HealState {
  version: 1;
  shapes: Record<string, ShapeState>;
}

export interface DailyCalls {
  day: string;
  modelCalls: number;
}

export const MAX_ATTEMPTS = 3;
export const MAX_CALLS_PER_ATTEMPT = 5;
export const MAX_CALLS_PER_EPISODE = 15;
export const ATTEMPT_TIMEOUT_MS = 10_000;
export const ATTEMPT_GAP_MS = 60_000;
export const DAILY_MODEL_CALLS = 30;
export const MAX_BROKEN = 5;
export const HIT_WINDOW = 5;
export const HIT_REQUIRED = 3;

export const HEAL_DAILY_KEY = "altview_heal_daily";

// Storage is shared with the page's own tabs and older builds, so every cap below keeps a corrupt or
// oversized value from growing without bound.
const MAX_SHAPES = 400;
const MAX_ENTRIES = 100;
const MAX_COUNT = 100_000;
const MAX_VERSION_LENGTH = 64;
const MAX_KEY_LENGTH = 500;
const SHAPE_KEY = /^[\w.~*\-/:|]+$/;
const ENTRY_KEY = /^[\w.-]{1,64}$/;
const ELEMENT_ID = /^[A-Za-z][\w-]{0,63}$/;
const TAG = /^[a-z][a-z0-9-]{0,39}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FAILURE_KINDS: readonly string[] = ["missing", "ambiguous", "changed"];

export function healKey(domain: string): string {
  return "altview_heal:" + domain;
}

function part(value: string): string {
  return value.replace(/[^\w.~*\-/:]/g, "_");
}

/** `viewId` is "google" for the built-in Google layout. Parts are reduced to plain characters so the key is safe anywhere. */
export function shapeKey(domain: string, kind: PageKind, template: string, viewId: string): string {
  return [part(domain.toLowerCase()), kind, part(template), part(viewId)].join("|");
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function own(source: Record<string, unknown>): [string, unknown][] {
  return Object.keys(source).slice(0, MAX_ENTRIES).map((key) => [key, source[key]]);
}

function readCount(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_COUNT ? value : 0;
}

function readTime(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function readRoleLocator(value: unknown): RoleLocator | null {
  const item = record(value);
  if (!item) return null;
  if (item.kind === "id") return typeof item.id === "string" && ELEMENT_ID.test(item.id) ? { kind: "id", id: item.id } : null;
  if (item.kind !== "path") return null;
  const { tag, landmarkId, nth } = item;
  if (typeof tag !== "string" || !TAG.test(tag) || typeof nth !== "number" || !Number.isInteger(nth) || nth < 0 ||
      nth > MAX_RELOCATE_INDEX) return null;
  if (landmarkId !== null && (typeof landmarkId !== "string" || !ELEMENT_ID.test(landmarkId))) return null;
  return { kind: "path", tag, landmarkId, nth };
}

function readRebind(value: unknown): Rebind | null {
  const item = record(value);
  if (!item || (item.state !== "pending" && item.state !== "confirmed")) return null;
  const fingerprint = readFingerprint(item.fingerprint);
  if (!fingerprint) return null;
  const target = record(item.target);
  if (!target) return null;
  if ("kind" in target) {
    const locator = readRoleLocator(target);
    return locator ? { target: locator, fingerprint, state: item.state } : null;
  }
  return isLayoutAnchor(target) ? { target: { tag: target.tag, signature: target.signature }, fingerprint, state: item.state } : null;
}

function readHits(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > MAX_ENTRIES || !value.every((hit) => hit === 0 || hit === 1)) return null;
  return value.slice(-HIT_WINDOW);
}

function readMap<T>(value: unknown, read: (item: unknown) => T | null): Record<string, T> {
  const out: Record<string, T> = {};
  const source = record(value);
  if (!source) return out;
  for (const [key, item] of own(source)) {
    if (key === "__proto__" || !ENTRY_KEY.test(key)) continue;
    const entry = read(item);
    if (entry !== null) out[key] = entry;
  }
  return out;
}

export function emptyShape(): ShapeState {
  return { rebinds: {}, attempts: 0, failedAttempts: 0, modelCalls: 0, lastAttempt: 0, overrides: {}, hits: {} };
}

function readShape(value: unknown): ShapeState | null {
  const item = record(value);
  if (!item) return null;
  const shape: ShapeState = {
    rebinds: readMap(item.rebinds, readRebind),
    attempts: readCount(item.attempts),
    failedAttempts: readCount(item.failedAttempts),
    modelCalls: readCount(item.modelCalls),
    lastAttempt: readTime(item.lastAttempt) ?? 0,
    overrides: readMap(item.overrides, readFingerprint),
    hits: readMap(item.hits, readHits),
  };
  const givenUpAt = readTime(item.givenUpAt);
  const version = item.givenUpVersion;
  // A give-up without a usable version cannot be tied to this build, so it is dropped rather than trusted.
  if (givenUpAt !== undefined && typeof version === "string" && version.length > 0 && version.length <= MAX_VERSION_LENGTH) {
    shape.givenUpAt = givenUpAt;
    shape.givenUpVersion = version;
  }
  const failure = record(item.lastFailure);
  const failedAt = failure ? readTime(failure.at) : undefined;
  if (failure && failedAt !== undefined && FAILURE_KINDS.includes(failure.kind as string)) {
    shape.lastFailure = { kind: failure.kind as FailureKind, at: failedAt };
  }
  return shape;
}

/** Never throws: anything unreadable is dropped field by field, and an unknown version reads as empty. */
export function readHealState(value: unknown): HealState {
  const state: HealState = { version: 1, shapes: {} };
  const item = record(value);
  const shapes = item?.version === 1 ? record(item.shapes) : null;
  if (!shapes) return state;
  for (const key of Object.keys(shapes).slice(0, MAX_SHAPES)) {
    if (key === "__proto__" || key.length > MAX_KEY_LENGTH || !SHAPE_KEY.test(key)) continue;
    const shape = readShape(shapes[key]);
    if (shape) state.shapes[key] = shape;
  }
  return state;
}

export function readDailyCalls(value: unknown): DailyCalls {
  const item = record(value);
  if (!item || typeof item.day !== "string" || !DAY.test(item.day) || readCount(item.modelCalls) !== item.modelCalls) {
    return { day: "", modelCalls: 0 };
  }
  return { day: item.day, modelCalls: item.modelCalls as number };
}

export function recordHit(shape: ShapeState, id: string, resolved: boolean): ShapeState {
  const previous = Object.prototype.hasOwnProperty.call(shape.hits, id) ? shape.hits[id] : [];
  return { ...shape, hits: { ...shape.hits, [id]: [...previous, resolved ? 1 : 0].slice(-HIT_WINDOW) } };
}

/** Whether a missing element is drift. A page view and the Google layout expect every element; others learn it from load history. */
export function isExpected(shape: ShapeState, id: string, appliesTo: AppliesTo | "google"): boolean {
  if (appliesTo === "page" || appliesTo === "google") return true;
  const hits = Object.prototype.hasOwnProperty.call(shape.hits, id) ? shape.hits[id] : [];
  return hits.slice(-HIT_WINDOW).reduce((sum, hit) => sum + hit, 0) >= HIT_REQUIRED;
}

function isGivenUp(shape: ShapeState, version: string): boolean {
  return shape.givenUpAt !== undefined && shape.givenUpVersion === version;
}

/** A give-up from another extension version no longer applies, and neither do the counters it stopped at. */
function isStale(shape: ShapeState): boolean {
  return shape.givenUpAt !== undefined;
}

export function mayAttempt(shape: ShapeState, now: number, version: string, daily: DailyCalls, today: string):
    "ok" | "wait" | "given-up" | "episode-limit" | "daily-limit" {
  if (isGivenUp(shape, version)) return "given-up";
  const stale = isStale(shape);
  if (!stale && (shape.attempts >= MAX_ATTEMPTS || shape.modelCalls >= MAX_CALLS_PER_EPISODE)) return "episode-limit";
  if (daily.day === today && daily.modelCalls >= DAILY_MODEL_CALLS) return "daily-limit";
  return now - shape.lastAttempt < ATTEMPT_GAP_MS ? "wait" : "ok";
}

function withoutGiveUp(shape: ShapeState): ShapeState {
  const { givenUpAt: _at, givenUpVersion: _version, ...rest } = shape;
  return rest;
}

/** Counts an attempt. Callers re-read the shape first and check `mayAttempt` on that fresh copy. */
export function startAttempt(shape: ShapeState, now: number): ShapeState {
  const base = isStale(shape) ? { ...withoutGiveUp(shape), attempts: 0, failedAttempts: 0, modelCalls: 0 } : shape;
  return { ...base, attempts: base.attempts + 1, lastAttempt: now };
}

export function addModelCalls(shape: ShapeState, daily: DailyCalls, today: string, calls: number):
    { shape: ShapeState; daily: DailyCalls } {
  const day = daily.day === today ? daily : { day: today, modelCalls: 0 };
  return {
    shape: { ...shape, modelCalls: shape.modelCalls + calls },
    daily: { day: today, modelCalls: day.modelCalls + calls },
  };
}

export function giveUp(shape: ShapeState, now: number, version: string): ShapeState {
  return { ...shape, givenUpAt: now, givenUpVersion: version };
}

/** Gives up at MAX_ATTEMPTS failures. */
export function failAttempt(shape: ShapeState, now: number, version: string): ShapeState {
  const next = { ...shape, failedAttempts: shape.failedAttempts + 1 };
  return next.failedAttempts >= MAX_ATTEMPTS ? giveUp(next, now, version) : next;
}

function endEpisode(shape: ShapeState): ShapeState {
  const { lastFailure: _failure, ...rest } = shape;
  return { ...rest, attempts: 0, failedAttempts: 0, modelCalls: 0 };
}

/** Pending rebinds become confirmed, which ends the drift episode. */
export function confirmRebinds(shape: ShapeState): ShapeState {
  const rebinds: Record<string, Rebind> = {};
  for (const [id, rebind] of Object.entries(shape.rebinds)) rebinds[id] = { ...rebind, state: "confirmed" };
  return endEpisode({ ...shape, rebinds });
}

export function undoRepair(shape: ShapeState): ShapeState {
  return { ...shape, rebinds: {}, overrides: {} };
}

/** "Try again": a fresh episode. The attempt gap still applies, so a double click cannot start two attempts. */
export function resetBudget(shape: ShapeState): ShapeState {
  return endEpisode(withoutGiveUp(shape));
}
