import { isAlternateSiteViewEnabled, normalizeSiteDomain } from "./domain-settings";
import type { UserPreferences } from "./types";

/**
 * Advanced, per-site code the user writes themselves. It lives in chrome.storage.local only, is
 * never sent anywhere and is never part of a contribution.
 */
export const MAX_SITE_CSS_BYTES = 32 * 1024;
export const MAX_SITE_JS_BYTES = 64 * 1024;
export const SITE_CSS_PREFIX = "altview_site_css:";
export const SITE_JS_PREFIX = "altview_site_js:";
export const USER_SCRIPT_ID_PREFIX = "altview-user-script:";

export interface SiteCode {
  code: string;
  enabled: boolean;
}

export const siteCssKey = (domain: string) => SITE_CSS_PREFIX + domain;
export const siteScriptKey = (domain: string) => SITE_JS_PREFIX + domain;

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function readSiteCode(value: unknown, maxBytes: number): SiteCode | null {
  if (!value || typeof value !== "object") return null;
  const { code, enabled } = value as Partial<SiteCode>;
  if (typeof code !== "string" || typeof enabled !== "boolean" || byteLength(code) > maxBytes) return null;
  return { code, enabled };
}

/**
 * Common multi-part public suffixes. A single label is always a suffix (except localhost), so this
 * list only needs the two-label ones; it is deliberately compact, not the full Public Suffix List.
 */
const PUBLIC_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "ltd.uk", "plc.uk", "net.uk", "sch.uk",
  "com.au", "net.au", "org.au", "edu.au", "gov.au", "co.nz", "org.nz", "net.nz", "co.jp", "ne.jp", "or.jp", "ac.jp",
  "co.in", "net.in", "org.in", "co.za", "org.za", "com.br", "net.br", "org.br", "com.mx", "com.ar", "com.cn", "net.cn",
  "org.cn", "com.tw", "com.hk", "com.sg", "com.tr", "co.kr", "co.il", "com.my", "com.ph", "com.vn", "com.ua", "com.pl",
  "com.es", "com.pt", "com.ru", "co.id", "co.th", "com.co", "com.pe", "com.ng", "co.ke",
  "github.io", "gitlab.io", "pages.dev", "workers.dev", "vercel.app", "netlify.app", "herokuapp.com",
  "blogspot.com", "appspot.com", "web.app", "firebaseapp.com", "azurewebsites.net", "cloudfront.net",
]);

/** A bare suffix such as "com" or "co.uk" is not a website: code saved for it would run on every site under it. */
export function isPublicSuffix(domain: string): boolean {
  const host = normalizeSiteDomain(domain);
  if (!host) return false;
  return host.includes(".") ? PUBLIC_SUFFIXES.has(host) : host !== "localhost";
}

/** The site a piece of custom code may be saved for: a real site, not a public suffix. */
export function normalizeCodeDomain(value: string): string | null {
  const domain = normalizeSiteDomain(value);
  return domain && !isPublicSuffix(domain) ? domain : null;
}

/** The domains whose code can apply to a host: the host itself and its parents ("a.b.c.com" → b.c.com, c.com). */
export function domainCandidates(hostname: string): string[] {
  const host = normalizeSiteDomain(hostname);
  if (!host) return [];
  const labels = host.split(".");
  const result: string[] = [];
  for (let start = 0; start < labels.length; start++) {
    const candidate = labels.slice(start).join(".");
    if (!isPublicSuffix(candidate)) result.push(candidate);
  }
  return result;
}

/** Advanced code runs only while Advanced editing, AltView and the site's own AltView switch are all on. */
export function advancedCodeAllowed(hostname: string, prefs: UserPreferences): boolean {
  return prefs.enabled && prefs.advancedEditing && isAlternateSiteViewEnabled(hostname, prefs, []);
}

export function cssKeysFor(hostname: string): string[] {
  return domainCandidates(hostname).map(siteCssKey);
}

/** The custom CSS for a page: parent domains first, so a more specific site can override. */
export function desiredCss(hostname: string, prefs: UserPreferences, stored: Record<string, unknown>): string {
  if (!advancedCodeAllowed(hostname, prefs)) return "";
  return domainCandidates(hostname).reverse()
    .map((domain) => readSiteCode(stored[siteCssKey(domain)], MAX_SITE_CSS_BYTES))
    .filter((entry): entry is SiteCode => !!entry && entry.enabled && !!entry.code.trim())
    .map((entry) => entry.code)
    .join("\n");
}

export interface PlannedScript {
  id: string;
  matches: string[];
  /** Subdomains whose own AltView switch is off, so the script must not run there. */
  excludeMatches: string[];
  code: string;
}

export const userScriptId = (domain: string) => USER_SCRIPT_ID_PREFIX + domain;

export function userScriptMatches(domain: string): string[] {
  return ["*://" + domain + "/*", "*://*." + domain + "/*"];
}

/** Subdomains of `domain` that have a per-site setting turning AltView off. */
function disabledSubdomains(domain: string, prefs: UserPreferences): string[] {
  const result: string[] = [];
  for (const key of Object.keys(prefs.domainSettings ?? {})) {
    const sub = normalizeSiteDomain(key);
    if (sub && sub.endsWith("." + domain) && !advancedCodeAllowed(sub, prefs)) result.push(sub);
  }
  return [...new Set(result)].sort();
}

/** Which scripts should be registered right now, given every stored value. */
export function planUserScripts(prefs: UserPreferences, stored: Record<string, unknown>): PlannedScript[] {
  const plan: PlannedScript[] = [];
  for (const [key, value] of Object.entries(stored)) {
    if (!key.startsWith(SITE_JS_PREFIX)) continue;
    const domain = normalizeCodeDomain(key.slice(SITE_JS_PREFIX.length));
    const entry = readSiteCode(value, MAX_SITE_JS_BYTES);
    if (!domain || !entry || !entry.enabled || !entry.code.trim() || !advancedCodeAllowed(domain, prefs)) continue;
    plan.push({
      id: userScriptId(domain), matches: userScriptMatches(domain), code: entry.code,
      excludeMatches: disabledSubdomains(domain, prefs).flatMap(userScriptMatches),
    });
  }
  return plan.sort((a, b) => a.id.localeCompare(b.id));
}

export interface UserScriptsApi {
  getScripts(filter?: { ids?: string[] }): Promise<{ id: string; matches?: string[]; excludeMatches?: string[]; js?: { code?: string }[] }[]>;
  register(scripts: unknown[]): Promise<void>;
  unregister(filter?: { ids?: string[] }): Promise<void>;
  /** Present from Chrome 133, the same release that documents `worldId`. */
  getWorldConfigurations?(): Promise<unknown>;
}

export type UserScriptsState = "ready" | "needs-permission" | "needs-toggle";

interface UserScriptsHost {
  permissions?: { contains(query: { permissions: string[] }): Promise<boolean> };
  userScripts?: UserScriptsApi;
}

/**
 * Where the user stands: the optional permission, then Chrome's own per-extension switch. With the
 * switch off `chrome.userScripts` is undefined (Chrome 138+) or its calls throw (older versions).
 */
export async function userScriptsState(host: UserScriptsHost = chrome as unknown as UserScriptsHost): Promise<UserScriptsState> {
  let granted = false;
  try { granted = Boolean(await host.permissions?.contains({ permissions: ["userScripts"] })); } catch { /* unsupported */ }
  if (!granted) return "needs-permission";
  try {
    await host.userScripts!.getScripts();
    return "ready";
  } catch {
    return "needs-toggle";
  }
}

export interface UserScriptsSync {
  /** False when the API is not usable (permission missing or Chrome's switch is off). */
  available: boolean;
  /** Script ids that Chrome refused to register; the others are in place. */
  failed: string[];
}

const sameList = (a: string[] | undefined, b: string[]) => JSON.stringify(a ?? []) === JSON.stringify(b);

/**
 * Makes the registered scripts match the plan, touching Chrome only when something differs. Each
 * script is registered on its own, so one that Chrome rejects never takes the others down.
 */
export async function syncUserScripts(api: UserScriptsApi | undefined, plan: PlannedScript[]): Promise<UserScriptsSync> {
  if (!api) return { available: false, failed: [] };
  try {
    const ours = (await api.getScripts()).filter(({ id }) => id.startsWith(USER_SCRIPT_ID_PREFIX));
    const current = (script: PlannedScript) => ours.some((existing) => existing.id === script.id &&
      existing.js?.[0]?.code === script.code && sameList(existing.matches, script.matches) &&
      sameList(existing.excludeMatches, script.excludeMatches));
    const stale = ours.filter((existing) => !plan.some((script) => script.id === existing.id && current(script)));
    if (stale.length) await api.unregister({ ids: stale.map(({ id }) => id) });
    // USER_SCRIPT is the default world; naming it needs a Chrome that documents the property.
    const named = typeof api.getWorldConfigurations === "function";
    const failed: string[] = [];
    for (const script of plan.filter((candidate) => !current(candidate))) {
      const registration: Record<string, unknown> = {
        id: script.id, matches: script.matches, js: [{ code: script.code }], runAt: "document_idle", allFrames: false,
      };
      if (script.excludeMatches.length) registration.excludeMatches = script.excludeMatches;
      if (named) registration.world = "USER_SCRIPT";
      try { await api.register([registration]); } catch { failed.push(script.id); }
    }
    return { available: true, failed };
  } catch {
    return { available: false, failed: [] };
  }
}
