import { isPersonalEdit, readLayout, type SavedLayout } from "./layout-authoring";
import { layoutSiteUrl } from "./saved-layouts";

export const CONTRIBUTION_REPOSITORY = "jhsenjaliya/AltView_Extension";

export function createLayoutContribution(address: string, name: string, saved: SavedLayout) {
  const url = layoutSiteUrl(address);
  if (!url) return null;
  // Notes, replaced text and filter words are the user's own; they never leave the device.
  const edits = saved.edits.filter((edit) => !isPersonalEdit(edit));
  // Fingerprints, baseline, and early selectors stay on this device.
  const { fingerprints: _fingerprints, baseline: _baseline, earlySelectors: _earlySelectors, ...shareable } = saved;
  const layout = readLayout({ ...shareable, edits, name });
  if (!layout?.edits.length) return null;
  return { url: url.href, layout, omittedNotes: saved.edits.length - edits.length };
}

export function githubContributionUrl(path: string): string {
  const url = new URL(`https://github.com/${CONTRIBUTION_REPOSITORY}/new/main`);
  url.searchParams.set("filename", path);
  return url.href;
}
