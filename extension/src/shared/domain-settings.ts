import type { DomainSettings, UserPreferences } from "./types";

export function normalizeSiteDomain(value: string): string | null {
  const domain = value.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  if (!domain || domain.length > 253 || !domain.split(".").every(
    (label) => label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
  )) return null;
  try {
    return new URL(`https://${domain}`).hostname === domain ? domain : null;
  } catch {
    return null;
  }
}

export function matchesDomain(hostname: string, domainRule: string): boolean {
  const host = normalizeSiteDomain(hostname);
  const rule = normalizeSiteDomain(domainRule);
  return Boolean(host && rule && (host === rule || host.endsWith(`.${rule}`)));
}

export function resolveDomainSetting(
  hostname: string,
  prefs: UserPreferences,
  field: "alternateViewEnabled" | "contentBoxesEnabled",
): { domain: string; settings: DomainSettings } | undefined {
  const entry = Object.entries(prefs.domainSettings ?? {})
    .filter(([domain, settings]) => matchesDomain(hostname, domain) && typeof settings[field] === "boolean")
    .sort(([a], [b]) => b.length - a.length)[0];
  return entry ? { domain: entry[0], settings: entry[1] } : undefined;
}

export function isAlternateSiteViewEnabled(
  hostname: string, prefs: UserPreferences, adapterIds: string[] = [],
): boolean {
  const override = resolveDomainSetting(hostname, prefs, "alternateViewEnabled");
  if (override) return override.settings.alternateViewEnabled === true;
  if (!prefs.siteRestructuringEnabled || prefs.siteViewsExcludedDomains.some((domain) => matchesDomain(hostname, domain))) {
    return false;
  }
  return adapterIds.length === 0 || adapterIds.some((id) =>
    !prefs.disabledSiteAdapters.some((value) => value === id ||
      (value.startsWith(`${id}:`) && matchesDomain(hostname, value.slice(id.length + 1)))),
  );
}

export function getDomainPreferences(hostname: string, prefs: UserPreferences, adapterIds: string[] = []) {
  const override = resolveDomainSetting(hostname, prefs, "contentBoxesEnabled");
  const blocked = prefs.blockedDomains.some((domain) => matchesDomain(hostname, domain) &&
    (!override || (normalizeSiteDomain(domain)?.length ?? 0) > override.domain.length));
  const allowed = prefs.allowedDomains.some((domain) => matchesDomain(hostname, domain));
  const patterns = override
    ? override.settings.contentBoxUrlPatterns ?? []
    : blocked || allowed ? [] : prefs.allowedUrlPatterns;
  return {
    alternateViewEnabled: isAlternateSiteViewEnabled(hostname, prefs, adapterIds),
    contentBoxesEnabled: !blocked && (override
      ? override.settings.contentBoxesEnabled === true
      : allowed || patterns.length > 0),
    contentBoxUrlPatterns: patterns,
  };
}
