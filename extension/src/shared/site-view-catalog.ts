import { matchesDomain, normalizeSiteDomain } from "./domain-settings";

declare const __SITE_VIEW_CATALOG_URL__: string;
const CATALOG_URL = typeof __SITE_VIEW_CATALOG_URL__ === "string" ? __SITE_VIEW_CATALOG_URL__ : "";
const CACHE_KEY = "myspace_site_view_catalog";
const REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const MAX_RESPONSE_BYTES = 32_768;
const GOOGLE_ADAPTER = "google-search-ai-overview";
const BOX_DESCRIPTION = "Use whitespace to display content you choose.";

export interface SiteViewConfiguration {
  domain: string;
  alternateView: { description: string; tags: string[]; adapterIds: string[] };
  contentBoxes: { description: string };
}

const GOOGLE_SITE_VIEW: SiteViewConfiguration = {
  domain: "google.com",
  alternateView: {
    description: "Show the AI Overview beside the search results, with extra sections in a side column.",
    tags: ["AI Overview"],
    adapterIds: [GOOGLE_ADAPTER],
  },
  contentBoxes: { description: BOX_DESCRIPTION },
};

const VEDAPATH_SITE_VIEW: SiteViewConfiguration = {
  domain: "vedapath.app",
  alternateView: {
    description: "Read Taittiriya Upanishad 1.4.1 with word splits and clickable meanings below each Sanskrit line.",
    tags: ["Verse study"],
    adapterIds: ["vedapath-verse"],
  },
  contentBoxes: { description: BOX_DESCRIPTION },
};

export const BUNDLED_SITE_VIEW_CATALOG: SiteViewConfiguration[] = [GOOGLE_SITE_VIEW, VEDAPATH_SITE_VIEW];

function isGoogleDomain(domain: string): boolean {
  return /(^|\.)google\.[a-z.]+$/.test(domain);
}

export function supportsAlternateSiteView(configuration: SiteViewConfiguration): boolean {
  const ids = configuration.alternateView.adapterIds;
  if (configuration.domain === VEDAPATH_SITE_VIEW.domain) {
    return ids.length === 1 && ids[0] === VEDAPATH_SITE_VIEW.alternateView.adapterIds[0];
  }
  return isGoogleDomain(configuration.domain) && ids.length > 0 && ids.every((id) => id === GOOGLE_ADAPTER);
}

export function getSiteViewConfiguration(hostname: string, catalog: SiteViewConfiguration[]): SiteViewConfiguration {
  const domain = normalizeSiteDomain(hostname) ?? hostname;
  const match = catalog.filter((entry) => matchesDomain(domain, entry.domain))
    .sort((a, b) => b.domain.length - a.domain.length)[0];
  if (match) {
    if (isGoogleDomain(domain) && match.alternateView.adapterIds.length === 0) {
      return {
        ...match,
        domain,
        alternateView: {
          ...match.alternateView,
          adapterIds: [...GOOGLE_SITE_VIEW.alternateView.adapterIds],
        },
      };
    }
    return { ...match, domain };
  }
  if (isGoogleDomain(domain)) return { ...GOOGLE_SITE_VIEW, domain };
  return {
    domain,
    alternateView: { description: "No alternate site view is available for this domain yet.", tags: [], adapterIds: [] },
    contentBoxes: { description: BOX_DESCRIPTION },
  };
}

export function validateSiteViewCatalog(input: unknown): SiteViewConfiguration[] | null {
  if (!input || typeof input !== "object") return null;
  const payload = input as { version?: unknown; sites?: unknown };
  if (payload.version !== 1 || !Array.isArray(payload.sites) || payload.sites.length > 64) return null;
  const result: SiteViewConfiguration[] = [];
  const seen = new Set<string>();
  const text = (value: unknown, max: number): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= max;
  for (const value of payload.sites) {
    if (!value || typeof value !== "object") return null;
    const { domain: rawDomain, alternateView, contentBoxes } = value;
    const domain = typeof rawDomain === "string" ? normalizeSiteDomain(rawDomain) : null;
    if (!domain || seen.has(domain) || !alternateView || !contentBoxes ||
      !text(alternateView.description, 180) || !text(contentBoxes.description, 180) ||
      !Array.isArray(alternateView.tags) || alternateView.tags.length > 4 ||
      !alternateView.tags.every((tag: unknown) => text(tag, 32)) ||
      !Array.isArray(alternateView.adapterIds) || alternateView.adapterIds.length > 8 ||
      !alternateView.adapterIds.every((id: unknown) => text(id, 64))) return null;
    seen.add(domain);
    result.push({
      domain,
      alternateView: { description: alternateView.description.trim(), tags: [...alternateView.tags], adapterIds: [...alternateView.adapterIds] },
      contentBoxes: { description: contentBoxes.description.trim() },
    });
  }
  return result;
}

async function readCatalogResponse(response: Response): Promise<unknown> {
  if (!response.ok || Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES || !response.body) {
    throw new Error("Invalid catalog response");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw new Error("Catalog response too large");
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } finally {
    await reader.cancel();
  }
}

export async function loadSiteViewCatalog(endpoint = CATALOG_URL): Promise<SiteViewConfiguration[]> {
  const local = typeof chrome !== "undefined" ? chrome.storage?.local : undefined;
  let sites = BUNDLED_SITE_VIEW_CATALOG;
  let checkedAt = 0;
  try {
    const saved = local ? (await local.get(CACHE_KEY))[CACHE_KEY] : undefined;
    const valid = validateSiteViewCatalog(saved);
    if (valid) sites = [...new Map([...sites, ...valid].map((entry) => [entry.domain, entry])).values()];
    const timestamp = saved && typeof saved === "object" && "checkedAt" in saved ? saved.checkedAt : undefined;
    if (valid && typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp <= Date.now()) checkedAt = timestamp;
  } catch { /* Keep packaged defaults when local storage is unavailable. */ }
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.username || url.password || Date.now() - checkedAt < REFRESH_INTERVAL_MS) return sites;
  } catch { return sites; }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(endpoint, { signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer" });
    const remote = validateSiteViewCatalog(await readCatalogResponse(response));
    if (!remote) throw new Error("Invalid site catalog");
    const merged = [...new Map([...BUNDLED_SITE_VIEW_CATALOG, ...remote].map((entry) => [entry.domain, entry])).values()];
    if (local) await local.set({ [CACHE_KEY]: { version: 1, sites: remote, checkedAt: Date.now() } });
    return merged;
  } catch {
    // Failed refreshes retain the last valid catalog and do not change permissions.
    return sites;
  } finally { clearTimeout(timer); }
}
