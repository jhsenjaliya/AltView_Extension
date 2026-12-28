import { normalizeSiteDomain } from "./domain-settings";

export interface PermissionsHost {
  contains(query: { origins: string[] }): Promise<boolean>;
  request?(query: { origins: string[] }): Promise<boolean>;
}

/** Exact origin match pattern for a page URL (ports are omitted per Chrome match-pattern rules). */
export function siteOriginPattern(url: URL): string {
  return `${url.protocol}//${url.hostname}/*`;
}

/** Origin match patterns covering a domain and its subdomains for per-site advanced code. */
export function domainOriginPatterns(domain: string): string[] {
  const host = normalizeSiteDomain(domain);
  if (!host) return [];
  const patterns = [`https://${host}/*`, `http://${host}/*`];
  if (host.includes(".")) {
    patterns.push(`https://*.${host}/*`, `http://*.${host}/*`);
  }
  return patterns;
}

/**
 * Checks whether AltView already has host permission for `origins`, and if not, prompts the user
 * via `chrome.permissions.request`. Must be called from a user gesture when prompting.
 */
export async function ensureSiteAccess(
  origins: string[],
  permissions: PermissionsHost | undefined = typeof chrome !== "undefined" ? chrome.permissions : undefined,
): Promise<boolean> {
  if (!origins.length) return false;
  if (!permissions?.contains) return true;
  try {
    if (await permissions.contains({ origins })) return true;
  } catch {
    return false;
  }
  if (!permissions.request) return false;
  try {
    return Boolean(await permissions.request({ origins }));
  } catch {
    return false;
  }
}
