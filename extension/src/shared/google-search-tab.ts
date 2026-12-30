export type GoogleSearchTab = "all" | "news" | "forums" | "shopping";

const SUPPORTED_TABS = new Set<GoogleSearchTab>(["all", "news", "forums", "shopping"]);

const AI_MODE_DOM_SELECTOR =
  "#rcnt.Dylz0d, #center_col.Dylz0d, #eKIzJc.OEFRze, #eKIzJc.Dylz0d, [data-lf-root]";

const ACTIVE_TAB_SELECTOR =
  '[role="tab"][aria-selected="true"], [role="link"][aria-current="page"], a[aria-current="page"], .n6jPcf, .q3y1kd';

const UNSUPPORTED_TAB_LABEL_RE =
  /^(?:ai\s+mode|images|videos|short\s+videos|web|books|maps|flights|finance)$/i;

export function normalizeGoogleSearchTab(value: unknown): GoogleSearchTab {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase() as GoogleSearchTab;
    if (SUPPORTED_TABS.has(normalized)) {
      return normalized;
    }
  }
  return "all";
}

export function googleSearchTabLabel(tab: GoogleSearchTab): string | null {
  switch (tab) {
    case "news":
      return "News";
    case "forums":
      return "Forums";
    case "shopping":
      return "Shopping";
    default:
      return null;
  }
}

/**
 * Resolves the Google Search vertical from URL query parameters (`udm`, `tbm`).
 * Returns `null` for unsupported specialist tabs such as Images (`udm=2`), Videos (`udm=7`),
 * Web (`udm=14`), Short videos (`udm=39`), or AI Mode (`udm=50`).
 */
export function resolveGoogleSearchTabFromUrl(url: URL): GoogleSearchTab | null {
  const tbm = url.searchParams?.get("tbm")?.trim().toLowerCase();
  if (tbm) {
    if (tbm === "nws") return "news";
    if (tbm === "shop") return "shopping";
    return null;
  }

  const udm = url.searchParams?.get("udm")?.trim().toLowerCase();
  if (udm && udm !== "0") {
    if (udm === "12" || udm === "news") return "news";
    if (udm === "18" || udm === "forums") return "forums";
    if (udm === "28" || udm === "37" || udm === "shopping" || udm === "shop") return "shopping";
    return null;
  }

  return "all";
}

function tabFromLabel(rawLabel: string | null | undefined): GoogleSearchTab | null | undefined {
  const label = (rawLabel ?? "").replace(/\s+/g, " ").trim();
  if (!label) return undefined;
  if (/ai\s+mode/i.test(label) || UNSUPPORTED_TAB_LABEL_RE.test(label)) return null;
  if (/^all$/i.test(label)) return "all";
  if (/^news$/i.test(label)) return "news";
  if (/^(?:forums|discussions(?:\s+and\s+forums)?)$/i.test(label)) return "forums";
  if (/^(?:shopping|products)$/i.test(label)) return "shopping";
  return undefined;
}

/**
 * Detects the active Google Search tab from both URL parameters and in-page active-tab DOM state.
 * Returns `null` for AI Mode or unsupported specialist tabs.
 */
export function detectGoogleSearchTab(doc: Document): GoogleSearchTab | null {
  if (doc.querySelector(AI_MODE_DOM_SELECTOR)) {
    return null;
  }

  const activeTab = doc.querySelector<HTMLElement>(ACTIVE_TAB_SELECTOR);
  if (activeTab && /ai\s+mode/i.test(activeTab.textContent || "")) {
    return null;
  }

  let urlTab: GoogleSearchTab | null = "all";
  const href = doc.location?.href ?? "";
  if (href) {
    try {
      urlTab = resolveGoogleSearchTabFromUrl(new URL(href));
    } catch {
      urlTab = "all";
    }
  }
  if (urlTab === null) {
    return null;
  }
  if (urlTab !== "all") {
    return urlTab;
  }

  if (activeTab) {
    const domTab = tabFromLabel(activeTab.textContent);
    if (domTab !== undefined) {
      return domTab;
    }
  }

  return "all";
}
