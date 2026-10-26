import type { UserPreferences } from "./types";

function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^www\./, "");
}

export function matchesDomain(hostname: string, domainRule: string): boolean {
  const normalizedHost = normalizeDomain(hostname);
  const normalizedRule = normalizeDomain(domainRule);

  if (!normalizedRule) {
    return false;
  }

  return (
    normalizedHost === normalizedRule || normalizedHost.endsWith(`.${normalizedRule}`)
  );
}

export function validateUrlPatterns(patterns: string[]): string | null {
  for (const [index, pattern] of patterns.entries()) {
    try {
      if (!pattern.trim()) {
        return `URL regex rule ${index + 1} must not be empty.`;
      }
      new RegExp(pattern);
    } catch {
      return `URL regex rule ${index + 1} is invalid. Use a JavaScript regex pattern without / delimiters or flags.`;
    }
  }
  return null;
}

export function isContentBoxAllowed(url: string, prefs: UserPreferences): boolean {
  if (!prefs.enabled) {
    return false;
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    if (prefs.blockedDomains.some((domain) => matchesDomain(parsed.hostname, domain))) {
      return false;
    }
    return (
      prefs.allowedDomains.some((domain) => matchesDomain(parsed.hostname, domain)) ||
      prefs.allowedUrlPatterns.some((pattern) => {
        try {
          return Boolean(pattern.trim()) && new RegExp(pattern).test(parsed.href);
        } catch {
          return false;
        }
      })
    );
  } catch {
    return false;
  }
}
