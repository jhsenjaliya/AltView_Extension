import {
  MAX_SITE_CSS_BYTES, MAX_SITE_JS_BYTES, byteLength, isPublicSuffix, readSiteCode, siteCssKey, siteScriptKey, userScriptId, userScriptsState,
  type SiteCode, type UserScriptsState,
} from "../shared/advanced-code";
import { domainOriginPatterns, ensureSiteAccess } from "../shared/site-permissions";

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error(`Missing site code element: ${id}`);
  return value as T;
}

const STATE_COPY: Record<Exclude<UserScriptsState, "ready">, string> = {
  "needs-permission": "User scripts need an extra permission that AltView has not been given yet.",
  "needs-toggle": "Chrome’s “Allow User Scripts” switch is off for AltView. Open chrome://extensions, choose AltView → Details, turn on “Allow User Scripts”, then come back. Your script is saved and will start working once it is on.",
};

/** The advanced per-site editors: custom CSS and user JavaScript, stored on this device only. */
export class SiteCodeController {
  private shown = "";
  private saved: Record<"css" | "js", SiteCode> = { css: { code: "", enabled: false }, js: { code: "", enabled: false } };
  private loadToken = 0;

  constructor(
    private readonly domain: () => string,
    private readonly advanced: () => boolean,
    private readonly status: (message: string) => void,
  ) {
    for (const kind of ["css", "js"] as const) {
      const { code, enabled, save } = this.fields(kind);
      code.addEventListener("input", () => this.count(kind));
      save.addEventListener("click", () => void this.save(kind, code.value, enabled.checked));
      // The switch acts at once, on the text that was last saved.
      // Nothing is saved yet to switch, so the switch then waits for Save.
      enabled.addEventListener("change", () => {
        if (this.saved[kind].code) void this.save(kind, this.saved[kind].code, enabled.checked);
      });
    }
    element<HTMLButtonElement>("siteJsGrant").addEventListener("click", () => void this.requestPermission());
    chrome.permissions?.onAdded?.addListener(() => void this.refreshScriptState());
    window.addEventListener("focus", () => void this.refreshScriptState());
  }

  private fields(kind: "css" | "js") {
    const name = kind === "css" ? "Css" : "Js";
    return {
      code: element<HTMLTextAreaElement>(`site${name}Code`),
      enabled: element<HTMLInputElement>(`site${name}Enabled`),
      save: element<HTMLButtonElement>(`site${name}Save`),
      note: element<HTMLElement>(`site${name}Status`),
      counter: element<HTMLElement>(`site${name}Count`),
    };
  }

  private max(kind: "css" | "js"): number { return kind === "css" ? MAX_SITE_CSS_BYTES : MAX_SITE_JS_BYTES; }
  private key(kind: "css" | "js", domain: string): string { return kind === "css" ? siteCssKey(domain) : siteScriptKey(domain); }

  private count(kind: "css" | "js"): void {
    const { code, counter, save } = this.fields(kind);
    const size = byteLength(code.value);
    counter.textContent = `${size.toLocaleString()} / ${this.max(kind).toLocaleString()} bytes`;
    const tooLarge = size > this.max(kind);
    counter.style.color = tooLarge ? "#b91c1c" : "";
    save.disabled = tooLarge;
  }

  /** Shows or hides the area and loads the selected site's saved code when the site changes. */
  render(): void {
    const domain = this.domain();
    const visible = Boolean(domain) && this.advanced();
    const area = element<HTMLDetailsElement>("siteAdvanced");
    area.hidden = !visible;
    const key = visible ? domain : "";
    if (key === this.shown) return;
    this.shown = key;
    if (!visible) return;
    const token = ++this.loadToken;
    void chrome.storage.local.get([siteCssKey(domain), siteScriptKey(domain)]).then((values) => {
      if (token !== this.loadToken) return;
      for (const kind of ["css", "js"] as const) {
        const entry = readSiteCode(values[this.key(kind, domain)], this.max(kind)) ?? { code: "", enabled: false };
        this.saved[kind] = entry;
        const { code, enabled, note } = this.fields(kind);
        code.value = entry.code;
        enabled.checked = entry.enabled;
        note.textContent = "";
        this.count(kind);
      }
    });
    void this.refreshScriptState();
  }

  private async save(kind: "css" | "js", code: string, enabled: boolean): Promise<void> {
    const domain = this.shown;
    const { code: field, enabled: toggle, note } = this.fields(kind);
    if (!domain) return;
    if (isPublicSuffix(domain)) {
      note.textContent = "Code can’t be saved for “" + domain + "” because it covers many unrelated sites. Pick a specific site.";
      toggle.checked = this.saved[kind].enabled;
      return;
    }
    if (byteLength(code) > this.max(kind)) {
      note.textContent = "Too large to save.";
      toggle.checked = this.saved[kind].enabled;
      return;
    }
    if (kind === "js" && enabled && !this.saved.js.enabled && code.trim() &&
        !window.confirm("User scripts run with access to the page, including what you type and see there. Only run code you trust.\n\nTurn this script on for " + domain + "?")) {
      toggle.checked = this.saved.js.enabled;
      return;
    }
    if (enabled && code.trim() && !await ensureSiteAccess(domainOriginPatterns(domain))) {
      note.textContent = "Allow AltView access to " + domain + " to run custom " + (kind === "css" ? "CSS" : "JavaScript") + " on this site.";
      toggle.checked = this.saved[kind].enabled;
      return;
    }
    const key = this.key(kind, domain);
    try {
      if (code.trim()) await chrome.storage.local.set({ [key]: { code, enabled } });
      else await chrome.storage.local.remove(key);
    } catch {
      note.textContent = "Could not save. Please try again.";
      toggle.checked = this.saved[kind].enabled;
      return;
    }
    if (domain !== this.shown) return;
    this.saved[kind] = { code: code.trim() ? code : "", enabled: code.trim() ? enabled : false };
    toggle.checked = this.saved[kind].enabled;
    if (!code.trim()) field.value = "";
    note.textContent = code.trim() ? (enabled ? "Saved and on" : "Saved, off") : "Cleared";
    this.status(kind === "css" ? "Saved custom CSS" : "Saved user JavaScript");
    if (kind === "js") void this.refreshScriptState();
  }

  private async requestPermission(): Promise<void> {
    try { await chrome.permissions.request({ permissions: ["userScripts"] }); } catch { /* shown by the state below */ }
    await this.refreshScriptState();
  }

  private async refreshScriptState(): Promise<void> {
    if (!this.shown) return;
    // Turning Chrome's switch on fires no event, so ask the worker to bring registrations up to date.
    try { await chrome.runtime.sendMessage({ type: "ALTVIEW_USER_SCRIPTS_RESYNC" }); } catch { /* worker unavailable */ }
    const state = await userScriptsState();
    let failed = false;
    if (state === "ready") {
      try {
        const stored = (await chrome.storage.session?.get("altview_user_script_failures"))?.altview_user_script_failures;
        failed = Array.isArray(stored) && stored.includes(userScriptId(this.shown));
      } catch { /* no failure information */ }
    }
    const notice = element<HTMLElement>("siteJsState");
    notice.hidden = state === "ready" && !failed;
    notice.textContent = state !== "ready" ? STATE_COPY[state] :
      failed ? "Chrome refused to register this script, so it is not running. Check the code and save it again." : "";
    notice.dataset.state = state;
    element<HTMLButtonElement>("siteJsGrant").hidden = state !== "needs-permission";
  }
}
