import { DEFAULT_PREFERENCES } from "../shared/constants";
import { validateUrlPatterns } from "../shared/domain-rules";
import { getDomainPreferences, normalizeSiteDomain } from "../shared/domain-settings";
import {
  BUNDLED_SITE_VIEW_CATALOG, getSiteViewConfiguration, loadSiteViewCatalog,
  supportsAlternateSiteView, type SiteViewConfiguration,
} from "../shared/site-view-catalog";
import type { DomainSettings, UserPreferences } from "../shared/types";

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error(`Missing site preferences element: ${id}`);
  return value as T;
}

export class SitePreferencesController {
  private prefs = DEFAULT_PREFERENCES;
  private draft: Record<string, DomainSettings> = {};
  private catalog: SiteViewConfiguration[] = BUNDLED_SITE_VIEW_CATALOG;
  private selected = "google.com";
  private knownSites = new Set<string>(["google.com"]);
  private selectionTouched = false;
  private loaded = false;

  constructor(private readonly status: (message: string) => void) {
    this.selector.addEventListener("change", () => {
      if (!this.validate()) { this.selector.value = this.selected; return; }
      this.selected = this.selector.value;
      this.selectionTouched = true;
      this.render();
    });
    element<HTMLInputElement>("siteAlternateViewEnabled").addEventListener("change", (event) => {
      this.update({ alternateViewEnabled: (event.currentTarget as HTMLInputElement).checked });
    });
    this.boxes.addEventListener("change", () => {
      this.update({ contentBoxesEnabled: this.boxes.checked, contentBoxUrlPatterns: this.readPatterns() });
      this.render();
    });
    this.scope.addEventListener("change", () => {
      this.update({ contentBoxesEnabled: true, contentBoxUrlPatterns: this.readPatterns() });
      this.render();
    });
    this.patterns.addEventListener("input", () => {
      this.update({ contentBoxesEnabled: true, contentBoxUrlPatterns: this.readPatterns() });
      const error = this.patternError() ?? "";
      this.patterns.setCustomValidity(error);
      element<HTMLDivElement>("siteRuleError").textContent = error;
    });
    element<HTMLButtonElement>("addSiteButton").addEventListener("click", () => {
      const field = element<HTMLDivElement>("addSiteField");
      field.hidden = !field.hidden;
      if (!field.hidden) element<HTMLInputElement>("newSiteDomain").focus();
    });
    element<HTMLButtonElement>("confirmAddSite").addEventListener("click", () => this.addSite());
    element<HTMLInputElement>("newSiteDomain").addEventListener("input", (event) => {
      (event.currentTarget as HTMLInputElement).setCustomValidity("");
    });
    element<HTMLInputElement>("newSiteDomain").addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); this.addSite(); }
    });
  }

  private get selector() { return element<HTMLSelectElement>("siteDomain"); }
  private get boxes() { return element<HTMLInputElement>("siteContentBoxesEnabled"); }
  private get scope() { return element<HTMLSelectElement>("siteContentBoxScope"); }
  private get patterns() { return element<HTMLTextAreaElement>("siteAllowedUrlPatterns"); }

  load(prefs: UserPreferences, activeHostname: string): void {
    this.prefs = prefs;
    this.draft = structuredClone(prefs.domainSettings);
    for (const domain of [...Object.keys(this.draft), ...prefs.allowedDomains, ...prefs.blockedDomains, ...prefs.siteViewsExcludedDomains]) {
      const normalized = normalizeSiteDomain(domain);
      if (normalized) this.knownSites.add(normalized);
    }
    this.loaded = true;
    this.selectActiveDomain(activeHostname);
    this.render();
    void loadSiteViewCatalog().then((catalog) => {
      this.catalog = catalog;
      catalog.forEach((entry) => this.knownSites.add(entry.domain));
      // Refresh copy without discarding the selected site or unsaved permission edits.
      this.render(false);
    });
  }

  selectActiveDomain(hostname: string): void {
    const domain = normalizeSiteDomain(hostname);
    if (!domain) return;
    this.knownSites.add(domain);
    if (!this.selectionTouched) this.selected = domain;
    if (this.loaded) this.render();
  }

  getDomainSettings(): Record<string, DomainSettings> { return this.draft; }

  private update(settings: DomainSettings): void {
    this.selectionTouched = true;
    this.draft[this.selected] = { ...this.draft[this.selected], ...settings };
  }

  private readPatterns(): string[] {
    if (this.scope.value === "all") return [];
    const patterns = this.patterns.value.split("\n").map((line) => line.trim()).filter(Boolean);
    // A blank restricted rule must never become the empty-list domain-wide grant.
    return patterns.length ? patterns : [""];
  }

  private patternError(): string | null {
    if (!this.boxes.checked || this.scope.value !== "matching") return null;
    return validateUrlPatterns(this.readPatterns());
  }

  validate(): boolean {
    const error = this.patternError();
    this.patterns.setCustomValidity(error ?? "");
    element<HTMLDivElement>("siteRuleError").textContent = error ?? "";
    if (error) {
      element<HTMLDetailsElement>("sitePageRules").open = true;
      this.patterns.reportValidity();
      this.status(error);
    }
    return !error;
  }

  private addSite(): void {
    if (!this.validate()) return;
    const input = element<HTMLInputElement>("newSiteDomain");
    const domain = normalizeSiteDomain(input.value);
    input.setCustomValidity(domain ? "" : "Enter a domain, such as example.com.");
    if (!domain) { input.reportValidity(); return; }
    this.knownSites.add(domain);
    this.selected = domain;
    this.selectionTouched = true;
    this.draft[domain] ??= {};
    input.value = "";
    element<HTMLDivElement>("addSiteField").hidden = true;
    this.render();
  }

  private render(updateControls = true): void {
    if (!this.loaded) return;
    const configuration = getSiteViewConfiguration(this.selected, this.catalog);
    const preferences = getDomainPreferences(this.selected, { ...this.prefs, domainSettings: this.draft }, configuration.alternateView.adapterIds);
    const supported = supportsAlternateSiteView(configuration);
    const selectedBefore = this.selector.value;
    this.selector.replaceChildren(...Array.from(this.knownSites).sort().map((domain) => {
      const option = document.createElement("option"); option.value = domain; option.textContent = domain; return option;
    }));
    this.selector.value = this.selected;
    this.selector.disabled = false;
    this.boxes.disabled = false;
    element<HTMLButtonElement>("addSiteButton").disabled = false;
    element<HTMLDivElement>("siteViewDescription").textContent = supported
      ? configuration.alternateView.description
      : configuration.alternateView.adapterIds.length ? "This alternate view requires a supported extension adapter." : configuration.alternateView.description;
    element<HTMLDivElement>("siteViewTags").replaceChildren(...configuration.alternateView.tags.map((text) => {
      const tag = document.createElement("span"); tag.className = "site-view-tag"; tag.textContent = text; return tag;
    }));
    element<HTMLDivElement>("contentBoxDescription").textContent = configuration.contentBoxes.description;
    const alternate = element<HTMLInputElement>("siteAlternateViewEnabled");
    alternate.disabled = !supported;
    alternate.checked = supported && preferences.alternateViewEnabled;
    if (updateControls || selectedBefore !== this.selected) {
      alternate.checked = supported && preferences.alternateViewEnabled;
      this.boxes.checked = preferences.contentBoxesEnabled;
      this.scope.value = preferences.contentBoxUrlPatterns.length ? "matching" : "all";
      this.patterns.value = preferences.contentBoxUrlPatterns.join("\n");
      element<HTMLDivElement>("siteRuleError").textContent = "";
    }
    if (!supported) alternate.checked = false;
    element<HTMLDetailsElement>("sitePageRules").hidden = !this.boxes.checked;
    element<HTMLDivElement>("siteUrlPatternField").hidden = this.scope.value !== "matching";
    this.patterns.setCustomValidity(this.patternError() ?? "");
    element<HTMLButtonElement>("saveButton").disabled = false;
  }
}
