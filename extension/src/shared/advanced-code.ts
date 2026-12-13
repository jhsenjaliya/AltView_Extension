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

/** The domains whose code can apply to a host: the host itself and its parents ("a.b.c.com" → b.c.com, c.com). */
export function domainCandidates(hostname: string): string[] {
  const host = normalizeSiteDomain(hostname);
  if (!host) return [];
  const labels = host.split(".");
  if (labels.length === 1) return [host];
  const result: string[] = [];
  for (let start = 0; start <= labels.length - 2; start++) result.push(labels.slice(start).join("."));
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
  code: string;
}

export const userScriptId = (domain: string) => USER_SCRIPT_ID_PREFIX + domain;

export function userScriptMatches(domain: string): string[] {
  return ["*://" + domain + "/*", "*://*." + domain + "/*"];
}

/** Which scripts should be registered right now, given every stored value. */
export function planUserScripts(prefs: UserPreferences, stored: Record<string, unknown>): PlannedScript[] {
  const plan: PlannedScript[] = [];
  for (const [key, value] of Object.entries(stored)) {
    if (!key.startsWith(SITE_JS_PREFIX)) continue;
    const domain = normalizeSiteDomain(key.slice(SITE_JS_PREFIX.length));
    const entry = readSiteCode(value, MAX_SITE_JS_BYTES);
    if (!domain || !entry || !entry.enabled || !entry.code.trim() || !advancedCodeAllowed(domain, prefs)) continue;
    plan.push({ id: userScriptId(domain), matches: userScriptMatches(domain), code: entry.code });
  }
  return plan.sort((a, b) => a.id.localeCompare(b.id));
}

export interface UserScriptsApi {
  getScripts(filter?: { ids?: string[] }): Promise<{ id: string; matches?: string[]; js?: { code?: string }[] }[]>;
  register(scripts: unknown[]): Promise<void>;
  unregister(filter?: { ids?: string[] }): Promise<void>;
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

/**
 * Makes the registered scripts match the plan, touching Chrome only when something differs.
 * Returns false when the API is not usable (permission missing or the switch is off).
 */
export async function syncUserScripts(api: UserScriptsApi | undefined, plan: PlannedScript[]): Promise<boolean> {
  if (!api) return false;
  try {
    const ours = (await api.getScripts()).filter(({ id }) => id.startsWith(USER_SCRIPT_ID_PREFIX));
    const same = ours.length === plan.length && plan.every((script) => {
      const existing = ours.find(({ id }) => id === script.id);
      return existing && existing.js?.[0]?.code === script.code &&
        JSON.stringify(existing.matches) === JSON.stringify(script.matches);
    });
    if (same) return true;
    if (ours.length) await api.unregister({ ids: ours.map(({ id }) => id) });
    if (plan.length) {
      await api.register(plan.map((script) => ({
        id: script.id, matches: script.matches, js: [{ code: script.code }],
        runAt: "document_idle", world: "USER_SCRIPT", allFrames: false,
      })));
    }
    return true;
  } catch {
    return false;
  }
}
