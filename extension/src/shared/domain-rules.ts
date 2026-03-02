import type { UserPreferences } from "./types";

function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^www\./, "");
}

function matchesDomain(hostname: string, domainRule: string): boolean {
  const normalizedHost = normalizeDomain(hostname);
  const normalizedRule = normalizeDomain(domainRule);

  if (!normalizedRule) {
    return false;
  }

  return (
    normalizedHost === normalizedRule || normalizedHost.endsWith(`.${normalizedRule}`)
  );
}

export function isDomainBlocked(hostname: string, prefs: UserPreferences): boolean {
  if (prefs.blockedDomains.some((domain) => matchesDomain(hostname, domain))) {
    return true;
  }

  if (prefs.allowedDomains.length > 0) {
    return !prefs.allowedDomains.some((domain) => matchesDomain(hostname, domain));
  }

  return false;
}
