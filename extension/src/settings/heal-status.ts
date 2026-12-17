import { healKey, isViewShape, readHealState, type HealState, type ShapeState } from "../shared/heal-store";

export const HEAL_KEY_PREFIX = "altview_heal:";

/** Whether a storage change touches a site's heal state (not the daily call counter). */
export function isHealKey(key: string): boolean {
  return key.startsWith(HEAL_KEY_PREFIX);
}

function currentVersion(): string | null {
  try {
    return chrome.runtime.getManifest().version || null;
  } catch {
    return null;
  }
}

/** A give-up only counts for the build that made it: after an update the repair is tried afresh. */
function givenUpNow(shape: ShapeState, version: string | null): boolean {
  return shape.givenUpAt !== undefined && version !== null && shape.givenUpVersion === version;
}

/** What the Configuration Center says about one view: a give-up wins over an earlier repair. */
export function viewHealStatus(state: HealState | undefined, viewId: string): "given-up" | "repaired" | null {
  if (!state) return null;
  const version = currentVersion();
  const shapes = Object.keys(state.shapes).filter((key) => isViewShape(key, viewId)).map((key) => state.shapes[key]);
  if (shapes.some((shape) => givenUpNow(shape, version))) return "given-up";
  return shapes.some((shape) => Object.values(shape.rebinds).some(({ state: rebind }) => rebind === "confirmed")) ? "repaired" : null;
}

/** Whether the shapes of this view (the built-in Google layout is "google") hold a give-up for this build. */
export function hasGivenUp(state: HealState | undefined, viewId: string): boolean {
  if (!state) return false;
  const version = currentVersion();
  return Object.keys(state.shapes).some((key) => isViewShape(key, viewId) && givenUpNow(state.shapes[key], version));
}

export async function readSiteHealState(domain: string): Promise<HealState> {
  const key = healKey(domain);
  return readHealState((await chrome.storage.local.get(key))[key]);
}

/**
 * Changes some shapes of a site's heal state. Other tabs write the same key (and the page's content scripts
 * cannot share a lock with this page), so the state is read again right before the write, only the picked
 * shapes (picked on that fresh copy) are replaced, and the result is read back: when another writer put an
 * older copy over it, the change is made once more.
 */
export async function updateHealShapes(
  domain: string, pick: (key: string, shape: ShapeState) => boolean, change: (shape: ShapeState) => ShapeState,
): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const state = await readSiteHealState(domain);
    const shapes = { ...state.shapes };
    const written: Record<string, ShapeState> = {};
    for (const key of Object.keys(shapes)) {
      if (!pick(key, shapes[key])) continue;
      shapes[key] = change(shapes[key]);
      written[key] = shapes[key];
    }
    if (!Object.keys(written).length) return;
    await chrome.storage.local.set({ [healKey(domain)]: { version: 1, shapes } });
    const after = await readSiteHealState(domain);
    const stuck = Object.keys(written).every((key) =>
      JSON.stringify(after.shapes[key]) === JSON.stringify(readHealState({ version: 1, shapes: { [key]: written[key] } }).shapes[key]));
    if (stuck) return;
  }
}
