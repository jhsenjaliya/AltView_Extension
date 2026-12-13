import { normalizeSiteDomain } from "../shared/domain-settings";
import type { DomainSettings, UserPreferences } from "../shared/types";

type SiteLists = Pick<UserPreferences, "allowedDomains" | "blockedDomains" | "siteViewsExcludedDomains">;

/**
 * Settings the user chose deliberately. `alternateViewEnabled` alone is not one of them: it is
 * written as a by-product of touching the site switch on a domain that only has saved layouts.
 */
function deliberateSettings(settings: DomainSettings): DomainSettings {
  const { alternateViewEnabled: _ignored, ...rest } = settings;
  return rest;
}

/** True when a domain entry only holds the by-product `alternateViewEnabled` flag. */
export function isByProductOnly(settings: DomainSettings | undefined): boolean {
  return Boolean(settings) && Object.keys(settings!).length > 0 &&
    Object.keys(deliberateSettings(settings!)).length === 0;
}

function listedByPreferences(prefs: SiteLists): Set<string> {
  const domains = new Set<string>();
  for (const domain of [...prefs.allowedDomains, ...prefs.blockedDomains, ...prefs.siteViewsExcludedDomains]) {
    const normalized = normalizeSiteDomain(domain);
    if (normalized) domains.add(normalized);
  }
  return domains;
}

export interface ListedSitesInput {
  catalog: Iterable<string>;
  layoutDomains: Iterable<string>;
  /** Domains added through "+ Add" in this session. */
  added: Iterable<string>;
  draft: Record<string, DomainSettings>;
  prefs: SiteLists;
}

/**
 * Websites that belong in the dropdown, excluding the current tab's domain (always listed by the
 * caller). A domain stays when it has a built-in view, saved layouts, was added by the user, is
 * in an allow/block/exclude list, or has settings beyond the by-product `alternateViewEnabled`.
 */
export function listedSiteDomains(input: ListedSitesInput): Set<string> {
  const domains = new Set<string>([...input.catalog, ...input.layoutDomains, ...input.added, ...listedByPreferences(input.prefs)]);
  for (const [domain, settings] of Object.entries(input.draft)) {
    if (isByProductOnly(settings)) continue;
    const normalized = normalizeSiteDomain(domain);
    if (normalized) domains.add(normalized);
  }
  return domains;
}

/**
 * After the last layout of `domain` is deleted, drops the by-product `alternateViewEnabled` flag
 * (the switch no longer exists there) and the entry itself if nothing else is left. Content-box
 * settings and sites the user added are kept. Returns the same object when nothing changes.
 */
export function pruneDomainSettings(
  draft: Record<string, DomainSettings>, domain: string, keepEmpty: boolean,
): Record<string, DomainSettings> {
  const settings = draft[domain];
  if (!settings || settings.alternateViewEnabled === undefined) return draft;
  const next = { ...draft };
  const rest = deliberateSettings(settings);
  if (Object.keys(rest).length || keepEmpty) next[domain] = rest;
  else delete next[domain];
  return next;
}
