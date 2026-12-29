import { DEFAULT_PREFERENCES } from "../shared/constants";
import { validateUrlPatterns } from "../shared/domain-rules";
import { getDomainPreferences, matchesDomain, normalizeSiteDomain } from "../shared/domain-settings";
import {
  BUNDLED_SITE_VIEW_CATALOG, getSiteViewConfiguration, loadSiteViewCatalog,
  supportsAlternateSiteView, type SiteViewConfiguration,
} from "../shared/site-view-catalog";
import { saveUserPreferences } from "../shared/storage";
import { isViewShape, resetBudget, type HealState } from "../shared/heal-store";
import { hasGivenUp, isHealKey, readSiteHealState, updateHealShapes } from "./heal-status";
import { listedSiteDomains, pruneDomainSettings } from "./site-list";
import { LocalAiSettingsController } from "./local-ai-controls";
import type { DomainSettings, UserPreferences } from "../shared/types";

import { byId as element } from "./dom";

export class SitePreferencesController {
  private prefs = DEFAULT_PREFERENCES;
  private draft: Record<string, DomainSettings> = {};
  private catalog: SiteViewConfiguration[] = BUNDLED_SITE_VIEW_CATALOG;
  private selected = "";
  private added = new Set<string>();
  private layoutDomains = new Set<string>();
  private selectionTouched = false;
  private loaded = false;
  private lastActiveHostname = "";
  private patternSaveTimer: ReturnType<typeof setTimeout> | undefined;
  private patternDirtyDomain: string | null = null;
  private aiOverviewSide: UserPreferences["googleSearchAiOverviewSide"] = "right";
  private readonly localAiControls: LocalAiSettingsController;
  /** Repair state of the selected site; it only matters for the built-in Google layout. */
  private heal: HealState | undefined;
  private healDomain = "";
  private googleSection = false;

  constructor(
    private readonly status: (message: string) => void,
    private readonly onContentBoxesVisibilityChange?: (visible: boolean) => void,
    private readonly onSiteRendered?: () => void,
  ) {
    this.localAiControls = new LocalAiSettingsController({ onStatus: (msg) => this.status(msg) });
    try {
      chrome.storage?.onChanged?.addListener((changes, area) => {
        if (area === "local" && this.healDomain && Object.keys(changes).some((key) => isHealKey(key))) void this.loadHeal(this.healDomain);
      });
    } catch {
      // No extension storage (a plain page): there is no repair state to follow.
    }
    this.selector.addEventListener("change", () => {
      if (!this.validate()) { this.selector.value = this.selected; return; }
      this.selected = this.selector.value;
      this.selectionTouched = this.selected !== this.currentDomain;
      this.render();
    });
    element<HTMLInputElement>("siteAlternateViewEnabled").addEventListener("change", (event) => {
      if (!this.selected) return;
      this.update({ alternateViewEnabled: (event.currentTarget as HTMLInputElement).checked });
      this.render();
      if (this.validate()) void this.persistDomainSettings();
    });
    this.boxes.addEventListener("change", () => {
      if (!this.selected) return;
      this.update({ contentBoxesEnabled: this.boxes.checked, contentBoxUrlPatterns: this.readPatterns() });
      this.render();
      if (this.validate()) void this.persistDomainSettings();
    });

    const sideContainer = element<HTMLElement>("googleSearchAiOverviewSide");
    const updateAiSide = async (nextSide: UserPreferences["googleSearchAiOverviewSide"]) => {
      this.aiOverviewSide = nextSide;
      this.prefs = { ...this.prefs, googleSearchAiOverviewSide: this.aiOverviewSide };
      this.render(false);
      await this.save({ googleSearchAiOverviewSide: this.aiOverviewSide }, `Saved: AI Overview on ${this.aiOverviewSide}`);
    };
    sideContainer.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-ai-side]");
      if (!button || button.disabled) return;
      const nextSide = button.dataset.aiSide === "right" ? "right" : "left";
      void updateAiSide(nextSide);
    });
    sideContainer.addEventListener("change", () => {
      const raw = (sideContainer as unknown as { value?: string }).value ?? sideContainer.dataset.value;
      const nextSide = raw === "right" ? "right" : "left";
      void updateAiSide(nextSide);
    });

    element<HTMLElement>("googleSearchExtraSections").addEventListener("click", (event) => {
      const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-extra-sections]");
      if (!button || button.disabled) return;
      const value = button.dataset.extraSections;
      const googleSearchExtraSections: UserPreferences["googleSearchExtraSections"] =
        value === "edge" || value === "results" ? value : "side";
      this.prefs = { ...this.prefs, googleSearchExtraSections };
      this.render(false);
      void this.save({ googleSearchExtraSections }, "Saved Google Search layout preferences");
    });

    element<HTMLElement>("googleSearchResultDensity").addEventListener("click", (event) => {
      const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-result-density]");
      if (!button || button.disabled) return;
      const googleSearchResultDensity: UserPreferences["googleSearchResultDensity"] =
        button.dataset.resultDensity === "native" ? "native" : "compact";
      this.prefs = { ...this.prefs, googleSearchResultDensity };
      this.render(false);
      void this.save({ googleSearchResultDensity }, "Saved Google Search layout preferences");
    });

    element<HTMLDivElement>("googleSearchLayout").addEventListener("change", async (event) => {
      const id = (event.target as HTMLElement | null)?.id;
      if (
        id !== "googleSearchRelatedSearchesPopup" &&
        id !== "googleSearchTimeFilter" &&
        id !== "googleSearchAutoExpandAiOverview" &&
        id !== "googleSearchMaximizeContentSpace" &&
        id !== "googleSearchLocalAiOverview"
      ) return;
      const localAiToggle = document.getElementById("googleSearchLocalAiOverview") as HTMLInputElement | null;
      const updates = {
        googleSearchRelatedSearchesPopup: element<HTMLInputElement>("googleSearchRelatedSearchesPopup").checked,
        googleSearchTimeFilter: element<HTMLInputElement>("googleSearchTimeFilter").checked,
        googleSearchAutoExpandAiOverview: element<HTMLInputElement>("googleSearchAutoExpandAiOverview").checked,
        googleSearchMaximizeContentSpace: element<HTMLInputElement>("googleSearchMaximizeContentSpace").checked,
        ...(localAiToggle ? { googleSearchLocalAiOverview: localAiToggle.checked } : {}),
      };
      this.prefs = { ...this.prefs, ...updates };
      this.render(false);
      await this.save(updates, "Saved Google Search layout preferences");
    });

    document.getElementById("googleSearchKnowledgePanelMode")?.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-kp-mode]");
      if (!button || button.disabled) return;
      const googleSearchKnowledgePanelMode: UserPreferences["googleSearchKnowledgePanelMode"] =
        button.dataset.kpMode === "keep-only" ? "keep-only" : "above";
      this.prefs = { ...this.prefs, googleSearchKnowledgePanelMode };
      this.render(false);
      void this.save({ googleSearchKnowledgePanelMode }, "Saved Google Search layout preferences");
    });

    document.getElementById("googleSearchLocalAiKeepWarmMode")?.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-warm-mode]");
      if (!button || button.disabled) return;
      const raw = button.dataset.warmMode;
      const googleSearchLocalAiKeepWarmMode: UserPreferences["googleSearchLocalAiKeepWarmMode"] =
        raw === "off" || raw === "interval" ? raw : "always";
      this.prefs = { ...this.prefs, googleSearchLocalAiKeepWarmMode };
      this.render(false);
      void this.save({ googleSearchLocalAiKeepWarmMode }, "Saved Local AI keep-warm preference");
    });

    document.getElementById("googleSearchLocalAiKeepWarmMinutes")?.addEventListener("change", (event) => {
      const input = event.target as HTMLInputElement;
      const parsed = Number.parseInt(input.value, 10);
      const googleSearchLocalAiKeepWarmMinutes = Number.isFinite(parsed)
        ? Math.max(1, Math.min(1440, parsed))
        : 10;
      input.value = String(googleSearchLocalAiKeepWarmMinutes);
      this.prefs = { ...this.prefs, googleSearchLocalAiKeepWarmMinutes };
      void this.save({ googleSearchLocalAiKeepWarmMinutes }, "Saved Local AI keep-warm duration");
    });

    document.getElementById("googleSearchLocalAiCacheTtlMinutes")?.addEventListener("change", (event) => {
      const select = event.target as HTMLSelectElement;
      const parsed = Number.parseInt(select.value, 10);
      const googleSearchLocalAiCacheTtlMinutes = Number.isFinite(parsed)
        ? Math.max(0, Math.min(1440, parsed))
        : 60;
      this.prefs = { ...this.prefs, googleSearchLocalAiCacheTtlMinutes };
      void this.save({ googleSearchLocalAiCacheTtlMinutes }, "Saved Local AI cache duration");
    });

    this.localAiControls.bind();
    this.scope.addEventListener("change", () => {
      if (!this.selected) return;
      this.update({ contentBoxesEnabled: true, contentBoxUrlPatterns: this.readPatterns() });
      this.render();
      if (this.validate()) void this.persistDomainSettings();
    });
    this.patterns.addEventListener("input", () => {
      if (!this.selected) return;
      this.patternDirtyDomain = this.selected;
      this.update({ contentBoxesEnabled: true, contentBoxUrlPatterns: this.readPatterns() });
      const error = this.patternError() ?? "";
      this.patterns.setCustomValidity(error);
      element<HTMLDivElement>("siteRuleError").textContent = error;
      // Save after a pause in typing: each save is a sync storage write, which is rate limited.
      clearTimeout(this.patternSaveTimer);
      if (!error) this.patternSaveTimer = setTimeout(() => void this.persistDomainSettings(), 600);
    });
    this.patterns.addEventListener("change", () => {
      clearTimeout(this.patternSaveTimer);
      if (this.selected && !this.patternError()) void this.persistDomainSettings();
    });
    const addSiteBtn = document.getElementById("addSiteButton") as HTMLButtonElement | null;
    const confirmAddBtn = document.getElementById("confirmAddSite") as HTMLButtonElement | null;
    const newSiteInput = document.getElementById("newSiteDomain") as HTMLInputElement | null;
    addSiteBtn?.addEventListener("click", () => {
      const field = document.getElementById("addSiteField") as HTMLDivElement | null;
      if (!field) return;
      field.hidden = !field.hidden;
      if (!field.hidden) newSiteInput?.focus();
    });
    confirmAddBtn?.addEventListener("click", () => this.addSite());
    newSiteInput?.addEventListener("input", (event) => {
      (event.currentTarget as HTMLInputElement).setCustomValidity("");
    });
    newSiteInput?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); this.addSite(); }
    });
  }

  private get selector() { return element<HTMLSelectElement>("siteDomain"); }
  private get boxes() { return element<HTMLInputElement>("siteContentBoxesEnabled"); }
  private get scope() { return element<HTMLSelectElement>("siteContentBoxScope"); }
  private get patterns() { return element<HTMLTextAreaElement>("siteAllowedUrlPatterns"); }

  private resolveListedDomain(hostname: string): string {
    const domain = normalizeSiteDomain(hostname);
    if (!domain) return "";
    const listed = this.listedDomains();
    if (listed.has(domain)) return domain;
    const match = Array.from(listed)
      .filter((known) => matchesDomain(domain, known))
      .sort((a, b) => b.length - a.length)[0];
    if (match) return match;
    if (/(^|\.)google\.[a-z.]+$/.test(domain) && listed.has("google.com")) {
      return "google.com";
    }
    return domain;
  }

  /** Websites worth listing, not counting the current tab's domain. */
  private listedDomains(): Set<string> {
    return listedSiteDomains({
      catalog: this.catalog.map((entry) => entry.domain), layoutDomains: this.layoutDomains,
      added: this.added, draft: this.draft, prefs: this.prefs,
    });
  }

  get currentDomain(): string { return this.resolveListedDomain(this.lastActiveHostname); }
  get selectedDomain(): string { return this.selected; }
  get enabled(): boolean { return this.prefs.enabled; }
  get supportsBuiltIn(): boolean {
    return Boolean(this.selected && supportsAlternateSiteView(getSiteViewConfiguration(this.selected, this.catalog)));
  }
  get builtInName(): string {
    if (!this.selected) return "AltView";
    const configuration = getSiteViewConfiguration(this.selected, this.catalog);
    if (!supportsAlternateSiteView(configuration)) return "AltView";
    return configuration.alternateView.adapterIds.includes("google-search-ai-overview")
      ? "AI Split view"
      : "Verse study";
  }

  setLayoutDomains(domains: Set<string>): void {
    const emptied = [...this.layoutDomains].filter((domain) => !domains.has(domain));
    this.layoutDomains = domains;
    // A site whose last layout is gone loses the switch it only had for those layouts.
    let draft = this.draft;
    for (const domain of emptied) {
      if (supportsAlternateSiteView(getSiteViewConfiguration(domain, this.catalog))) continue;
      draft = pruneDomainSettings(draft, domain, this.added.has(domain));
    }
    const pruned = draft !== this.draft;
    this.draft = draft;
    if (this.selected && !this.listedDomains().has(this.selected) && this.selected !== this.currentDomain) {
      this.selected = "";
      this.selectionTouched = false;
    }
    if (!this.selectionTouched) this.selected = this.currentDomain;
    this.render(false);
    if (pruned && this.loaded && this.validate()) void this.persistDomainSettings();
  }

  load(prefs: UserPreferences, activeHostname: string): void {
    this.prefs = prefs;
    this.aiOverviewSide = prefs.googleSearchAiOverviewSide;
    this.draft = structuredClone(prefs.domainSettings);
    this.lastActiveHostname = activeHostname || this.lastActiveHostname;
    this.loaded = true;
    this.selectActiveDomain(this.lastActiveHostname);
    this.render();
    void loadSiteViewCatalog().then((catalog) => {
      this.catalog = catalog;
      this.selectActiveDomain(this.lastActiveHostname);
      // Refresh copy without discarding the selected site or unsaved permission edits.
      this.render(false);
    });
  }

  syncExternalPreferences(prefs: UserPreferences): void {
    if (!this.loaded) return;
    const dirtyDomain = this.patternDirtyDomain;
    const dirtySettings = dirtyDomain ? this.draft[dirtyDomain] : undefined;
    this.prefs = prefs;
    this.aiOverviewSide = prefs.googleSearchAiOverviewSide;
    this.draft = structuredClone(prefs.domainSettings);
    if (dirtyDomain && dirtySettings) {
      this.draft[dirtyDomain] = {
        ...(this.draft[dirtyDomain] ?? dirtySettings),
        contentBoxesEnabled: dirtySettings.contentBoxesEnabled,
        contentBoxUrlPatterns: [...(dirtySettings.contentBoxUrlPatterns ?? [])],
      };
    }
    const editingInvalid = Boolean(this.patternError()) || (typeof document !== "undefined" && document.activeElement === this.patterns);
    this.render(!editingInvalid);
  }

  selectActiveDomain(hostname: string): void {
    this.lastActiveHostname = hostname;
    if (!this.selectionTouched) this.selected = this.currentDomain;
    if (this.loaded) this.render();
  }

  getDomainSettings(): Record<string, DomainSettings> { return this.draft; }
  getAiOverviewSide(): UserPreferences["googleSearchAiOverviewSide"] { return this.aiOverviewSide; }

  getGoogleLayoutPreferences(): Pick<
    UserPreferences,
    | "googleSearchExtraSections"
    | "googleSearchRelatedSearchesPopup"
    | "googleSearchTimeFilter"
    | "googleSearchAutoExpandAiOverview"
    | "googleSearchResultDensity"
    | "googleSearchMaximizeContentSpace"
    | "googleSearchLocalAiOverview"
    | "googleSearchKnowledgePanelMode"
  > {
    return {
      googleSearchExtraSections: this.prefs.googleSearchExtraSections,
      googleSearchRelatedSearchesPopup: this.prefs.googleSearchRelatedSearchesPopup,
      googleSearchTimeFilter: this.prefs.googleSearchTimeFilter,
      googleSearchAutoExpandAiOverview: this.prefs.googleSearchAutoExpandAiOverview,
      googleSearchResultDensity: this.prefs.googleSearchResultDensity,
      googleSearchMaximizeContentSpace: this.prefs.googleSearchMaximizeContentSpace,
      googleSearchLocalAiOverview: this.prefs.googleSearchLocalAiOverview,
      googleSearchKnowledgePanelMode: this.prefs.googleSearchKnowledgePanelMode,
    };
  }

  private async persistDomainSettings(statusMessage = "Saved"): Promise<void> {
    this.patternDirtyDomain = null;
    this.prefs = { ...this.prefs, domainSettings: structuredClone(this.draft) };
    await this.save({ domainSettings: this.draft }, statusMessage);
  }

  /**
   * Writes and reports the outcome; a failed write is shown, never thrown. Open tabs pick the
   * change up through chrome.storage.onChanged, so no per-tab message is needed.
   */
  private async save(updates: Partial<UserPreferences>, statusMessage: string): Promise<void> {
    try {
      await saveUserPreferences(updates);
      this.status(statusMessage);
    } catch {
      this.status("Could not save settings. Please try again.");
    }
  }

  /** Reads the selected site's repair state; the line is drawn from it once it arrives. */
  private async loadHeal(domain: string): Promise<void> {
    let state: HealState | undefined;
    try {
      state = await readSiteHealState(domain);
    } catch {
      state = undefined;
    }
    if (domain !== this.selected) return;
    this.heal = state;
    this.renderHeal();
  }

  /** One line when Google changed its page and the alternate view gave up; it needs the user to say "Try again". */
  private renderHeal(): void {
    const line = element<HTMLElement>("googleHealStatus");
    const show = this.googleSection && hasGivenUp(this.heal, "google");
    line.hidden = !show;
    if (!show) {
      line.replaceChildren();
      return;
    }
    if (line.childElementCount) return;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "ghost-btn";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => void this.tryAgain());
    line.append("Google changed its page; the alternate view is off until AltView can match it again ", retry);
  }

  private async tryAgain(): Promise<void> {
    const domain = this.selected;
    if (!domain) return;
    try {
      await updateHealShapes(domain, (key, shape) => isViewShape(key, "google") && shape.givenUpAt !== undefined, resetBudget);
    } catch {
      this.status("Could not reset the repair. Try again.");
    }
    await this.loadHeal(domain);
  }

  private update(settings: DomainSettings): void {
    if (!this.selected) return;
    this.draft[this.selected] = { ...this.draft[this.selected], ...settings };
  }

  private readPatterns(): string[] {
    if (this.scope.value === "all") return [];
    const patterns = this.patterns.value.split("\n").map((line) => line.trim()).filter(Boolean);
    // A blank restricted rule must never become the empty-list domain-wide grant.
    return patterns.length ? patterns : [""];
  }

  private patternError(): string | null {
    if (!this.selected || !this.boxes.checked || this.scope.value !== "matching") return null;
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

  /** True while the Google Search settings are on show. */
  get showsGoogleOptions(): boolean { return this.googleSection; }

  /** On-device AI settings are not tied to a website, so they stay usable whichever one is selected. */
  private renderOnDeviceAi(): void {
    const mode = this.prefs.googleSearchLocalAiKeepWarmMode;
    const container = document.getElementById("googleSearchLocalAiKeepWarmMode");
    if (container) {
      container.dataset.value = mode;
      for (const button of container.querySelectorAll<HTMLButtonElement>("[data-warm-mode]")) {
        const active = button.getAttribute("data-warm-mode") === mode;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
        button.disabled = false;
      }
    }
    const wrap = document.getElementById("localAiKeepWarmMinutesWrap");
    if (wrap) wrap.hidden = mode !== "interval";
    const minutes = document.getElementById("googleSearchLocalAiKeepWarmMinutes") as HTMLInputElement | null;
    if (minutes) {
      minutes.value = String(this.prefs.googleSearchLocalAiKeepWarmMinutes);
      minutes.disabled = mode !== "interval";
    }
  }

  private addSite(): void {
    if (!this.validate()) return;
    const input = document.getElementById("newSiteDomain") as HTMLInputElement | null;
    if (!input) return;
    const domain = normalizeSiteDomain(input.value);
    input.setCustomValidity(domain ? "" : "Enter a domain, such as example.com.");
    if (!domain) { input.reportValidity(); return; }
    this.added.add(domain);
    this.selected = domain;
    this.selectionTouched = true;
    this.draft[domain] ??= {};
    input.value = "";
    const addSiteField = document.getElementById("addSiteField") as HTMLDivElement | null;
    if (addSiteField) addSiteField.hidden = true;
    this.render();
    void this.persistDomainSettings();
  }

  private render(updateControls = true): void {
    if (!this.loaded) return;
    this.renderOnDeviceAi();
    const selectedBefore = this.selector.value;
    const emptyOption = document.createElement("option");
    emptyOption.value = "";
    emptyOption.textContent = "Select a website";
    const current = this.currentDomain;
    const domains = this.listedDomains();
    if (current) domains.add(current);
    if (this.selected && !domains.has(this.selected)) {
      // The selected site stopped qualifying (for example its last layout was deleted).
      this.selected = current;
      this.selectionTouched = false;
    }
    const makeOption = (domain: string) => {
      const option = document.createElement("option");
      option.value = domain;
      option.textContent = (domain === current ? "Current page · " : "") + domain +
        (this.layoutDomains.has(domain) ? " · Yours" : "");
      return option;
    };
    this.selector.replaceChildren(current ? makeOption(current) : emptyOption,
      ...Array.from(domains).filter((domain) => domain !== current).sort().map(makeOption));
    this.selector.value = this.selected;
    this.selector.disabled = false;
    const addSiteBtn = document.getElementById("addSiteButton") as HTMLButtonElement | null;
    if (addSiteBtn) addSiteBtn.disabled = false;

    const alternate = element<HTMLInputElement>("siteAlternateViewEnabled");
    const placementSection = document.getElementById("placementEngineSection");

    if (!this.selected) {
      alternate.disabled = true;
      const name = document.getElementById("builtInLayoutName");
      if (name) name.textContent = "AltView";
      alternate.checked = false;
      this.boxes.disabled = true;
      this.boxes.checked = false;
      element<HTMLDivElement>("siteViewDescription").textContent = "Select a website to configure its view.";
      element<HTMLDivElement>("siteViewTags").replaceChildren();
      element<HTMLDivElement>("contentBoxDescription").textContent = "Use whitespace to display content you choose.";
      element<HTMLDivElement>("googleSearchLayout").hidden = true;
      this.googleSection = false;
      this.healDomain = "";
      this.renderHeal();
      element<HTMLDetailsElement>("sitePageRules").hidden = true;
      element<HTMLDivElement>("siteUrlPatternField").hidden = true;
      element<HTMLDivElement>("siteRuleError").textContent = "";
      this.patterns.setCustomValidity("");
      if (placementSection) placementSection.hidden = true;
      this.onContentBoxesVisibilityChange?.(false);
      this.onSiteRendered?.();
      return;
    }

    const configuration = getSiteViewConfiguration(this.selected, this.catalog);
    const supported = supportsAlternateSiteView(configuration);
    // The switch is site-wide: it covers the built-in view and the user's saved layouts.
    const hasLayouts = this.layoutDomains.has(this.selected);
    const switchable = supported || hasLayouts;
    const preferences = getDomainPreferences(this.selected, { ...this.prefs, domainSettings: this.draft },
      supported ? configuration.alternateView.adapterIds : []);
    const google = configuration.alternateView.adapterIds.includes("google-search-ai-overview");
    const name = document.getElementById("builtInLayoutName");
    if (name) name.textContent = supported ? this.builtInName : hasLayouts ? "AltView for this site" : "AltView";
    this.boxes.disabled = false;
    element<HTMLDivElement>("siteViewDescription").textContent = supported
      ? configuration.alternateView.description + (hasLayouts ? " Also applies your saved layouts." : "")
      : hasLayouts ? "Apply your saved layouts on this site."
      : configuration.alternateView.adapterIds.length ? "This alternate view requires a supported extension adapter." : configuration.alternateView.description;
    element<HTMLDivElement>("siteViewTags").replaceChildren(...configuration.alternateView.tags.map((text) => {
      const tag = document.createElement("span"); tag.className = "site-view-tag"; tag.textContent = text; return tag;
    }));
    element<HTMLDivElement>("contentBoxDescription").textContent = configuration.contentBoxes.description;
    alternate.disabled = !switchable;
    alternate.checked = switchable && preferences.alternateViewEnabled;
    element<HTMLDivElement>("googleSearchLayout").hidden = !supported || !google;
    this.googleSection = supported && google;
    // Leaving the Google section forgets its state, so coming back reads it afresh.
    if (!this.googleSection) this.healDomain = "";
    else if (this.healDomain !== this.selected) {
      this.healDomain = this.selected;
      this.heal = undefined;
      void this.loadHeal(this.selected);
    }
    this.renderHeal();

    const renderSegmented = (id: string, attr: string, currentValue: string, disabled: boolean) => {
      const container = element<HTMLElement>(id);
      container.dataset.value = currentValue;
      for (const button of container.querySelectorAll<HTMLButtonElement>(`[data-${attr}]`)) {
        const active = button.getAttribute(`data-${attr}`) === currentValue;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
        button.disabled = disabled;
      }
    };

    const googleDisabled = !alternate.checked;
    renderSegmented("googleSearchAiOverviewSide", "ai-side", this.aiOverviewSide, googleDisabled);
    renderSegmented("googleSearchExtraSections", "extra-sections", this.prefs.googleSearchExtraSections, googleDisabled);
    renderSegmented("googleSearchResultDensity", "result-density", this.prefs.googleSearchResultDensity, googleDisabled);

    const relatedPopupToggle = element<HTMLInputElement>("googleSearchRelatedSearchesPopup");
    relatedPopupToggle.checked = this.prefs.googleSearchRelatedSearchesPopup;
    relatedPopupToggle.disabled = googleDisabled;

    const timeFilterToggle = element<HTMLInputElement>("googleSearchTimeFilter");
    timeFilterToggle.checked = this.prefs.googleSearchTimeFilter;
    timeFilterToggle.disabled = googleDisabled;

    const autoExpandToggle = element<HTMLInputElement>("googleSearchAutoExpandAiOverview");
    autoExpandToggle.checked = this.prefs.googleSearchAutoExpandAiOverview;
    autoExpandToggle.disabled = googleDisabled;

    const maximizeToggle = element<HTMLInputElement>("googleSearchMaximizeContentSpace");
    maximizeToggle.checked = this.prefs.googleSearchMaximizeContentSpace;
    maximizeToggle.disabled = googleDisabled;

    const localAiToggle = document.getElementById("googleSearchLocalAiOverview") as HTMLInputElement | null;
    if (localAiToggle) {
      localAiToggle.checked = this.prefs.googleSearchLocalAiOverview;
      localAiToggle.disabled = googleDisabled;
    }
    if (document.getElementById("googleSearchKnowledgePanelMode")) {
      renderSegmented(
        "googleSearchKnowledgePanelMode",
        "kp-mode",
        this.prefs.googleSearchKnowledgePanelMode,
        googleDisabled || !this.prefs.googleSearchLocalAiOverview,
      );
    }
    const localAiDisabled = googleDisabled || !this.prefs.googleSearchLocalAiOverview;
    const cacheSelect = document.getElementById("googleSearchLocalAiCacheTtlMinutes") as HTMLSelectElement | null;
    if (cacheSelect) {
      cacheSelect.value = String(this.prefs.googleSearchLocalAiCacheTtlMinutes);
      cacheSelect.disabled = localAiDisabled;
    }
    if (updateControls || selectedBefore !== this.selected) {
      alternate.checked = switchable && preferences.alternateViewEnabled;
      this.boxes.checked = preferences.contentBoxesEnabled;
      this.scope.value = preferences.contentBoxUrlPatterns.length ? "matching" : "all";
      this.patterns.value = preferences.contentBoxUrlPatterns.join("\n");
      element<HTMLDivElement>("siteRuleError").textContent = "";
    }
    if (!switchable) alternate.checked = false;
    const contentBoxesRow = document.getElementById("siteContentBoxesRow");
    const contentBoxesVisible = !contentBoxesRow || !contentBoxesRow.hidden;
    const showContentControls = contentBoxesVisible && this.boxes.checked;
    element<HTMLDetailsElement>("sitePageRules").hidden = !showContentControls;
    element<HTMLDivElement>("siteUrlPatternField").hidden = this.scope.value !== "matching";
    this.patterns.setCustomValidity(this.patternError() ?? "");
    if (placementSection) placementSection.hidden = !showContentControls;
    this.onContentBoxesVisibilityChange?.(showContentControls);
    this.onSiteRendered?.();
  }
}
