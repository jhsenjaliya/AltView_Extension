import { authoringUrl, legacyRedditLayoutKey, pageLayoutKey } from "../shared/layout-authoring";
import { CONTRIBUTION_REPOSITORY, createLayoutContribution, githubContributionUrl } from "../shared/layout-contribution";
import {
  appliesToLabel, APPLIES_TO, chooseLayout, isDeletedPage, layoutApplies, listLayoutEntries, MAX_DESCRIPTION_LENGTH, MIGRATION_KEY,
  pageContext, readDescription, readMigrationMarker,
  type AppliesTo, type LayoutEntry, type PageContext,
} from "../shared/layout-store";
import { layoutSiteUrl, PAGE_VIEW_SUFFIX, readPageView, type PageView } from "../shared/saved-layouts";
import { summarizeLayout } from "../shared/edit-description";
import { describeLayoutWithModel } from "./layout-ai";
import { pageKindLabel } from "../shared/page-kind";
import { renderCreateStatus } from "./create-status";
import type { SitePreferencesController } from "./site-preferences";
import { healKey, isViewShape, readHealState, undoRepair, type HealState } from "../shared/heal-store";
import { isHealKey, updateHealShapes, viewHealStatus } from "./heal-status";

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function safeUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function tag(label: string, style = ""): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = "site-view-tag " + style;
  span.textContent = label;
  return span;
}

function button(label: string, action: () => void, icon?: string, iconOnly = true): HTMLButtonElement {
  const node = document.createElement("button");
  node.type = "button";
  node.className = "ghost-btn";
  if (icon) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "layout-icon");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.7");
    const use = document.createElementNS(svg.namespaceURI, "use");
    use.setAttribute("href", "#" + icon);
    svg.append(use);
    node.append(svg);
    if (iconOnly) {
      node.classList.add("icon-action");
      node.title = label;
      node.setAttribute("aria-label", label);
    } else {
      node.append(label);
    }
  } else {
    node.append(label);
  }
  node.addEventListener("click", action);
  return node;
}

type ActiveTab = { id: number; url: string };
interface LoadedPage {
  tab: ActiveTab;
  pageKey: string;
  legacyKey: string | null;
  view: PageView | null;
  /** Deleted on exactly this page by an older build: older feed layouts stay away. */
  deleted: boolean;
}

export class LayoutLibrary {
  private entries: LayoutEntry[] = [];
  /** Repair state of each site that has layouts, read with the layouts. */
  private heal = new Map<string, HealState>();
  private current: LoadedPage | null = null;
  private generation = 0;
  private busy = false;
  private migrationAsked = false;
  private reviewed: LayoutEntry | null = null;
  private reviewTrigger: HTMLElement | null = null;
  private contributionPath = "";
  private renderedCards = "";
  /** Layouts the on-device model was already asked to describe in this session. */
  private readonly described = new Set<string>();
  private describing = false;

  constructor(
    private readonly sites: SitePreferencesController,
    private readonly activeTab: () => ActiveTab | null,
  ) {
    element("layoutUseOriginal").onclick = () => void this.setView(this.hasChoices ? this.current?.view?.choice ?? "custom" : "built-in", true);
    element("contributionName").oninput = () => this.updateReview();
    element("contributionCopy").onclick = () => void this.copyContribution();
    element("contributionClose").onclick = () => this.closeReview(true);
    element("layoutContribution").addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.closeReview(true);
    });
    document.addEventListener("altview-editor-status", () => this.render());
    chrome.storage?.onChanged.addListener((changes, area) => {
      if (area === "local" && Object.keys(changes).some((key) => /^altview_(layout|site_layouts):/.test(key) ||
          key === MIGRATION_KEY || key.endsWith(PAGE_VIEW_SUFFIX) || isHealKey(key))) {
        void this.refresh();
      }
    });
  }

  async refresh(): Promise<void> {
    const generation = ++this.generation;
    const tab = this.activeTab();
    try {
      let values = await chrome.storage.local.get(null);
      // The background copies layouts saved by older versions the first time anything asks.
      if (!readMigrationMarker(values[MIGRATION_KEY]) && !this.migrationAsked) {
        this.migrationAsked = true;
        await chrome.runtime.sendMessage({ type: "ALTVIEW_LAYOUT_SETTINGS", action: "migrate" }).catch(() => {});
        values = await chrome.storage.local.get(null);
      }
      const pageKey = tab && authoringUrl(tab.url) ? await pageLayoutKey(tab.url) : null;
      if (generation !== this.generation) return;
      this.current = tab && pageKey ? {
        tab, pageKey, legacyKey: legacyRedditLayoutKey(tab.url), view: readPageView(values[pageKey + PAGE_VIEW_SUFFIX]),
        deleted: isDeletedPage(values, pageKey),
      } : null;
      this.entries = listLayoutEntries(values);
      this.heal = new Map(this.entries.map(({ domain }) => [domain, readHealState(values[healKey(domain)])]));
      this.sites.setLayoutDomains(new Set(this.entries.map(({ domain }) => domain)));
      this.render();
      void this.autoDescribe();
    } catch {
      if (generation === this.generation) this.status("Could not load saved layouts. Reopen Configuration Center to try again.");
    }
  }

  /** Layouts of the page's structure that the page editor found, published with its status. */
  private get similarIds(): Set<string> {
    try {
      return new Set(JSON.parse(element("createAltView").dataset.similar || "[]") as string[]);
    } catch {
      return new Set();
    }
  }

  private pageContext(): PageContext | null {
    if (!this.current) return null;
    const similar = this.similarIds;
    return pageContext(this.current.tab.url, this.current.pageKey, this.current.legacyKey, (entry) => similar.has(entry.id), this.current.deleted);
  }

  /** What the current page shows, and every layout that covers it, paused or not. */
  private pageChoice() {
    const ctx = this.pageContext();
    if (!ctx) return { ordered: [] as LayoutEntry[], choice: "none" as const, entry: null, covering: new Set<string>() };
    const shown = chooseLayout(this.entries, this.current?.view ?? null, ctx);
    return { ...shown, covering: new Set(this.entries.filter((entry) => layoutApplies(entry, ctx)).map(({ id }) => id)) };
  }

  private get hasChoices(): boolean {
    return this.pageChoice().ordered.length > 0;
  }

  private get onCurrentDomain(): boolean {
    const tab = this.activeTab();
    return Boolean(this.current && tab?.id === this.current.tab.id && tab.url === this.current.tab.url &&
      this.sites.selectedDomain === this.sites.currentDomain);
  }

  /** The site-wide switch also governs saved layouts; a disabled switch means there is nothing to turn off. */
  private get siteOn(): boolean {
    const toggle = element<HTMLInputElement>("siteAlternateViewEnabled");
    return toggle.disabled || toggle.checked;
  }

  private get editing(): boolean {
    return element("createAltView").dataset.editing === "true";
  }

  private status(text: string): void {
    const region = element("layoutLibraryStatus");
    region.textContent = text;
    region.hidden = !text;
  }

  render(): void {
    const selected = this.sites.selectedDomain;
    const current = this.onCurrentDomain;
    const builtIn = this.sites.supportsBuiltIn;
    const enabled = this.sites.enabled;
    const siteSwitch = element<HTMLInputElement>("siteAlternateViewEnabled");
    const builtInEnabled = siteSwitch.checked;
    const siteOn = this.siteOn;
    const page = this.pageChoice();
    const entries = this.entries.filter((entry) => entry.domain === selected);
    const view = this.current?.view;
    const customActive = siteOn && page.choice === "layout";
    const bundledActive = builtIn && builtInEnabled && !view?.paused && page.choice !== "layout";
    const originalActive = !enabled || Boolean(view?.paused) || (!customActive && !bundledActive);
    const hasChoice = Boolean(page.ordered.length || builtIn);

    element("layoutDomainBuiltIn").hidden = !builtIn;
    element("layoutDomainYours").hidden = !entries.length;
    element("builtInLayoutScope").hidden = !builtIn;
    // On the current Google Search page the view buttons above already switch AI Split view.
    element("builtInLayoutRow").hidden = current && siteOn && this.sites.showsGoogleOptions;
    element("builtInLayoutActive").hidden = !current || originalActive || !bundledActive || customActive || this.editing;
    element("currentLayoutContext").hidden = !current || (!hasChoice && !view?.paused);
    element("layoutBrowsing").hidden = !this.current || current || !selected;
    this.renderCreate(current, siteOn, page.ordered.length > 0);

    if (current && this.current) {
      const address = layoutSiteUrl(this.current.tab.url);
      element("currentLayoutAddress").textContent = address ? address.host + address.pathname : this.sites.currentDomain;
      const original = element<HTMLButtonElement>("layoutUseOriginal");
      original.setAttribute("aria-pressed", String(originalActive && !this.editing));
      original.disabled = this.busy || !enabled || this.editing;
      const locked = original.disabled || !siteOn;
      const builtInChoice = builtIn ? { name: this.sites.builtInName, active: bundledActive && !originalActive && !customActive } : null;
      this.renderChoices(page.ordered, customActive && !originalActive ? page.entry : null, builtInChoice, locked);
      element("currentLayoutStatus").textContent = !enabled ? "AltView is disabled." : !siteOn ? "AltView is off for this website." : this.editing ?
        "Editing on the current page." : originalActive ? "Showing Original View." :
        customActive ? "Showing " + page.entry?.layout.name : "Showing " + this.sites.builtInName;
    }

    const list = element("savedLayoutList");
    list.hidden = entries.length === 0;
    // Card buttons also depend on the site switch and on whether Create is blocked.
    const signature = JSON.stringify([entries, entries.map((entry) => this.healStatus(entry)),
      current ? [this.current?.pageKey, [...page.covering]] : null,
      customActive ? page.entry?.id : null, enabled, this.editing, this.busy, siteOn,
      element("createAltView").dataset.blocked ?? ""]);
    if (signature === this.renderedCards) return;
    this.renderedCards = signature;
    const focusedId = (document.activeElement as HTMLElement | null)?.dataset.layoutAction;
    list.replaceChildren(...entries.map((entry) => this.card(
      entry, current && page.covering.has(entry.id), enabled && customActive && page.entry?.id === entry.id,
    )));
    if (focusedId) Array.from(list.querySelectorAll<HTMLButtonElement>("button"))
      .find((control) => control.dataset.layoutAction === focusedId)?.focus();
    if (this.reviewed && !entries.some((entry) => entry.id === this.reviewed?.id &&
        JSON.stringify(entry.layout) === JSON.stringify(this.reviewed.layout))) this.closeReview();
  }

  private healStatus(entry: LayoutEntry): "given-up" | "repaired" | null {
    return viewHealStatus(this.heal.get(entry.domain), entry.id);
  }

  /** The same start as the card's "Edit on page" action. */
  private startEdit(entry: LayoutEntry): void {
    const start = element<HTMLButtonElement>("createAltView");
    start.dataset.editLayout = entry.id;
    start.click();
    delete start.dataset.editLayout;
  }

  private get canEditHere(): boolean {
    return this.sites.enabled && !this.editing && element<HTMLButtonElement>("createAltView").dataset.blocked !== "true";
  }

  /** One status line under a view's description when the site changed under it. */
  private healLine(entry: LayoutEntry, isCurrent: boolean): HTMLElement | null {
    const status = this.healStatus(entry);
    if (!status) return null;
    const line = document.createElement("p");
    line.className = "hint layout-heal-status";
    line.setAttribute("role", "status");
    line.dataset.status = status;
    if (status === "repaired") {
      line.append("Repaired automatically after the site changed ", button("Undo repair", () => void this.undoRepair(entry), undefined, false));
    } else {
      const edit = button("Edit view", () => this.startEdit(entry), undefined, false);
      // Editing happens on the page the view covers, like the card's own edit action.
      edit.disabled = !isCurrent || !this.canEditHere;
      line.append("The site changed and this view could not be repaired ", edit);
    }
    return line;
  }

  private async undoRepair(entry: LayoutEntry): Promise<void> {
    try {
      await updateHealShapes(entry.domain, (key) => isViewShape(key, entry.id), undoRepair);
    } catch {
      this.status("Could not undo the repair. Try again.");
    }
    await this.refresh();
  }

  /** One button for each layout that can show on this page, or a list when there are several. */
  private renderChoices(
    layouts: LayoutEntry[],
    active: LayoutEntry | null,
    builtInChoice: { name: string; active: boolean } | null,
    locked: boolean,
  ): void {
    const holder = element("layoutChoices");
    const signature = JSON.stringify([layouts.map(({ id, layout }) => [id, layout.name]), active?.id, builtInChoice, locked, this.editing]);
    if (holder.dataset.signature === signature) return;
    holder.dataset.signature = signature;
    const totalChoices = layouts.length + (builtInChoice ? 1 : 0);
    if (totalChoices > 2) {
      const label = document.createElement("label");
      label.className = "layout-choice-list";
      label.append("Layout on this page ");
      const select = document.createElement("select");
      select.className = "control";
      select.disabled = locked;
      const hasActive = Boolean(active || builtInChoice?.active);
      select.append(new Option("Choose a layout", "", !hasActive, !hasActive));
      if (builtInChoice) {
        select.append(new Option(builtInChoice.name, "__built-in__", builtInChoice.active, builtInChoice.active));
      }
      for (const { id, layout } of layouts) select.append(new Option(layout.name, id, id === active?.id, id === active?.id));
      select.onchange = () => {
        if (select.value === "__built-in__") void this.setView("built-in", false);
        else if (select.value) void this.setView("custom", false, select.value);
      };
      label.append(select);
      holder.replaceChildren(label);
      return;
    }
    const buttons: HTMLButtonElement[] = [];
    if (builtInChoice) {
      const control = button(builtInChoice.name, () => void this.setView("built-in", false), "icon-altview", false);
      control.setAttribute("aria-pressed", String(builtInChoice.active && !this.editing));
      control.disabled = locked;
      buttons.push(control);
    }
    for (const { id, layout } of layouts) {
      const control = button(layout.name, () => void this.setView("custom", false, id), "icon-altview", false);
      control.setAttribute("aria-pressed", String(active?.id === id && !this.editing));
      control.disabled = locked;
      buttons.push(control);
    }
    holder.replaceChildren(...buttons);
  }

  /**
   * "Create layout" is always visible and always starts a new layout. Changing a saved one happens
   * from its card ("Edit on page"), so a page can keep several.
   */
  private renderCreate(onCurrentPage: boolean, siteOn: boolean, hasLayouts: boolean): void {
    const start = element<HTMLButtonElement>("createAltView");
    const reason = !this.current ? "To create a layout, open a website and click the AltView toolbar icon." :
      !onCurrentPage ? "Open a page on this site to create a layout." :
      !this.sites.enabled ? "Turn on AltView to create a layout." :
      !siteOn ? "AltView is off for this website. Turn it on in Site preferences to create a layout." : "";
    const label = "Create layout";
    // layout-authoring.ts reads these when it refreshes the button state.
    start.dataset.blocked = reason ? "true" : "";
    start.dataset.label = label;
    // One status line: why the button is blocked, else a note about this page's layouts.
    start.dataset.status = reason || (onCurrentPage && hasLayouts ?
      "This page already has a layout. Create layout adds another one; use Edit on page on a layout below to change it." :
      "Create a layout for this page.");
    if (!this.editing) {
      element("createAltViewLabel").textContent = label;
      start.disabled = Boolean(reason);
    }
    renderCreateStatus();
  }

  /** One row per layout: name, where it applies, what it does, and its actions. */
  private card(entry: LayoutEntry, isCurrent: boolean, isActive: boolean): HTMLElement {
    const card = document.createElement("article");
    card.className = "layout-card layout-row";
    const main = document.createElement("div");
    main.className = "layout-row-main";
    const head = document.createElement("div");
    head.className = "layout-row-head";
    const title = document.createElement("h3");
    title.textContent = entry.layout.name;
    const tags = document.createElement("span");
    tags.className = "site-view-tags";
    tags.append(tag(appliesToLabel(entry.appliesTo, entry.domain, entry.match)));
    card.dataset.active = String(isActive && !this.editing);
    if (card.dataset.active === "true") tags.append(tag("Active", "layout-tag-active"));
    if (!entry.enabled) tags.append(tag("Paused"));
    head.append(title, tags);
    const description = document.createElement("p");
    description.className = "layout-description";
    description.textContent = entry.description ?? summarizeLayout(entry.layout.edits);
    description.dataset.source = entry.description ? (entry.descriptionAuto ? "ai" : "user") : "summary";
    if (entry.descriptionAuto) description.title = "Written by on-device AI. Use Edit description to change it.";
    const address = document.createElement("span");
    address.className = "site-description";
    const url = safeUrl(entry.url);
    address.textContent = url ? url.hostname + url.pathname : entry.url;
    const heal = this.healLine(entry, isCurrent);
    main.append(head, description, ...(heal ? [heal] : []), address);

    const actions = document.createElement("div");
    actions.className = "authoring-actions layout-row-actions";
    const action = (id: string, label: string, run: () => void, icon?: string, iconOnly = true) => {
      const control = button(label, run, icon, iconOnly);
      control.dataset.layoutAction = entry.id + id;
      return control;
    };
    if (isCurrent) {
      if (!isActive) {
        const use = action("use", "Use this layout", () => void this.setView("custom", false, entry.id), "icon-play");
        use.disabled = this.busy || !this.sites.enabled || !this.siteOn || this.editing;
        actions.append(use);
      }
      const edit = action("edit", "Edit on page", () => this.startEdit(entry), "icon-edit");
      edit.disabled = !this.canEditHere;
      actions.append(edit);
    } else {
      const use = action("use", entry.enabled ? "Pause layout" : "Resume layout", () => void this.mutate(entry, "enabled", {
        enabled: !entry.enabled,
      }), entry.enabled ? "icon-pause" : "icon-play");
      use.disabled = this.busy;
      actions.append(use);
    }
    const remove = action("delete", "Delete " + entry.layout.name, () => this.showDelete(card, entry), "icon-trash");
    remove.classList.add("danger-action");
    const more = document.createElement("details");
    more.className = "layout-more";
    const summary = document.createElement("summary");
    summary.className = "ghost-btn icon-action";
    summary.textContent = "⋯";
    summary.title = "More actions";
    summary.setAttribute("aria-label", "More actions for " + entry.layout.name);
    const extra = document.createElement("div");
    extra.className = "layout-more-menu";
    const rename = action("rename", "Rename", () => { more.open = false; this.showRename(card, entry); }, undefined, false);
    const describe = action("describe", "Edit description", () => { more.open = false; this.showDescribe(card, entry); }, undefined, false);
    const share = action("pr", "Submit as PR", () => { more.open = false; this.openReview(entry, summary); }, "icon-pr", false);
    rename.disabled = remove.disabled = describe.disabled = this.busy || (isCurrent && this.editing);
    extra.append(this.appliesSelect(entry), rename, describe, share);
    more.append(summary, extra);
    actions.append(remove, more);
    card.append(main, actions);
    return card;
  }

  /** Changes where a saved layout applies. */
  private appliesSelect(entry: LayoutEntry): HTMLLabelElement {
    const label = document.createElement("label");
    label.className = "layout-applies";
    label.append("Applies to ");
    const select = document.createElement("select");
    select.className = "control";
    select.dataset.layoutAction = entry.id + "applies";
    select.disabled = this.busy;
    const names: Record<AppliesTo, string> = {
      page: "This page only",
      similar: (entry.match && entry.match.kind !== "other" ? "Other " + pageKindLabel(entry.match.kind) : "Pages like this") +
        " on " + entry.domain,
      site: "All of " + entry.domain,
    };
    for (const value of APPLIES_TO) {
      const option = new Option(names[value], value, false, value === entry.appliesTo);
      option.disabled = value === "page" && !entry.pageKey;
      select.append(option);
    }
    select.onchange = () => void this.mutate(entry, "applies", { appliesTo: select.value });
    label.append(select);
    return label;
  }

  private showRename(card: HTMLElement, entry: LayoutEntry): void {
    card.querySelector(".layout-confirm")?.remove();
    const form = document.createElement("form");
    form.className = "layout-confirm layout-review";
    const label = document.createElement("label");
    label.textContent = "Layout name";
    const input = document.createElement("input");
    input.className = "control";
    input.required = true;
    input.maxLength = 60;
    input.value = entry.layout.name;
    label.append(input);
    const save = document.createElement("button");
    save.type = "submit";
    save.className = "ghost-btn";
    save.textContent = "Save name";
    form.append(label, save, button("Cancel", () => form.remove()));
    form.onsubmit = (event) => {
      event.preventDefault();
      if (input.value.trim()) void this.mutate(entry, "rename", { name: input.value });
    };
    card.append(form);
    input.select();
  }

  private showDescribe(card: HTMLElement, entry: LayoutEntry): void {
    card.querySelector(".layout-confirm")?.remove();
    const form = document.createElement("form");
    form.className = "layout-confirm layout-review";
    const label = document.createElement("label");
    label.textContent = "Description";
    const input = document.createElement("textarea");
    input.className = "control";
    input.rows = 2;
    input.maxLength = MAX_DESCRIPTION_LENGTH;
    input.placeholder = summarizeLayout(entry.layout.edits);
    input.value = entry.description ?? "";
    label.append(input);
    const note = document.createElement("p");
    note.className = "hint";
    note.setAttribute("role", "status");
    const save = document.createElement("button");
    save.type = "submit";
    save.className = "ghost-btn";
    save.textContent = "Save description";
    const write = button("Write with on-device AI", () => void (async () => {
      write.disabled = true;
      note.textContent = "Writing on this device…";
      const text = await this.modelDescription(entry, true);
      write.disabled = false;
      if (text) {
        input.value = text;
        note.textContent = "Review it, then save.";
      } else {
        note.textContent = "On-device AI is not available in this browser. Write a description yourself.";
      }
    })());
    write.hidden = !("LanguageModel" in globalThis);
    form.append(label, note, save, write, button("Cancel", () => form.remove()));
    form.onsubmit = (event) => {
      event.preventDefault();
      void this.mutate(entry, "describe", { description: readDescription(input.value) ?? "" });
    };
    card.append(form);
    input.focus();
  }

  private async modelDescription(entry: LayoutEntry, allowDownload: boolean): Promise<string | null> {
    const url = safeUrl(entry.url);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30000);
    try {
      return readDescription(await describeLayoutWithModel({
        site: entry.domain, path: url?.pathname ?? "/", scope: appliesToLabel(entry.appliesTo, entry.domain, entry.match),
        summary: summarizeLayout(entry.layout.edits), name: entry.layout.name,
      }, abort.signal, allowDownload));
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Fills in a description for layouts that have none, one at a time, when the on-device model is
   * already on this device. A description the user writes always replaces it.
   */
  private async autoDescribe(): Promise<void> {
    if (this.describing || !("LanguageModel" in globalThis)) return;
    const next = this.entries.find((entry) => !entry.description && !this.described.has(entry.id) && entry.layout.edits.length);
    if (!next) return;
    this.describing = true;
    this.described.add(next.id);
    try {
      const description = await this.modelDescription(next, false);
      if (description) {
        await chrome.runtime.sendMessage({
          type: "ALTVIEW_LAYOUT_SETTINGS", action: "describe", id: next.id, expected: next.layout, description, auto: true,
        });
      }
    } catch {
      // Descriptions are optional; the summary stays.
    } finally {
      this.describing = false;
    }
    void this.autoDescribe();
  }

  private showDelete(card: HTMLElement, entry: LayoutEntry): void {
    card.querySelector(".layout-confirm")?.remove();
    const box = document.createElement("div");
    box.className = "layout-confirm layout-review";
    const text = document.createElement("p");
    text.textContent = "Delete “" + entry.layout.name + "”? This can’t be undone.";
    const cancel = button("Cancel", () => box.remove());
    box.append(text, button("Delete layout", () => void this.mutate(entry, "delete")), cancel);
    card.append(box);
    cancel.focus();
  }

  private async setView(choice: PageView["choice"], paused: boolean, layout?: string): Promise<void> {
    if (!this.current || !this.onCurrentDomain || this.editing) return;
    const tab = this.current.tab;
    await this.write({ action: "view", url: tab.url, tabId: tab.id, view: { choice, paused, ...(layout ? { layout } : {}) } });
  }

  private async mutate(entry: LayoutEntry, action: string, data = {}): Promise<void> {
    await this.write({ action, id: entry.id, expected: entry.layout, ...data });
  }

  private async write(message: Record<string, unknown>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.status("");
    this.render();
    try {
      const reply = await chrome.runtime.sendMessage({ type: "ALTVIEW_LAYOUT_SETTINGS", ...message });
      if (!reply?.ok) this.status(reply?.reason ?? "Could not save the change. Check the current page and try again.");
      await this.refresh();
    } catch {
      this.status("Could not save the change. Try again.");
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private openReview(entry: LayoutEntry, trigger: HTMLElement): void {
    this.reviewed = entry;
    this.reviewTrigger = trigger;
    this.contributionPath = "contributions/layouts/" + crypto.randomUUID() + ".json";
    element<HTMLInputElement>("contributionName").value = entry.layout.name;
    element("contributionFile").textContent = this.contributionPath;
    element("contributionRepository").textContent = CONTRIBUTION_REPOSITORY;
    element("layoutContribution").hidden = false;
    this.updateReview();
    element("contributionName").focus();
  }

  private closeReview(restoreFocus = false): void {
    this.reviewed = null;
    element("layoutContribution").hidden = true;
    if (restoreFocus) {
      if (this.reviewTrigger?.isConnected) this.reviewTrigger.focus();
      else element("siteDomain").focus();
    }
    this.reviewTrigger = null;
  }

  private updateReview(): void {
    if (!this.reviewed) return;
    const name = element<HTMLInputElement>("contributionName").value;
    const data = createLayoutContribution(this.reviewed.url, name, this.reviewed.layout);
    const payload = element<HTMLTextAreaElement>("contributionPayload");
    const link = element<HTMLAnchorElement>("contributionGitHub");
    payload.value = data ? JSON.stringify({ url: data.url, layout: data.layout }, null, 2) + "\n" : "";
    element<HTMLButtonElement>("contributionCopy").disabled = !data;
    link.hidden = !data;
    if (data) link.href = githubContributionUrl(this.contributionPath);
    else link.removeAttribute("href");
    element("contributionNotice").textContent = !name.trim() ? "Enter a public layout name." :
      !data ? "This layout has no shareable changes." : data.omittedNotes ? "Your notes, replaced text and filter words were removed from the public file." : "";
  }

  private async copyContribution(): Promise<void> {
    const payload = element<HTMLTextAreaElement>("contributionPayload");
    try {
      await navigator.clipboard.writeText(payload.value);
      if (this.reviewed) element("contributionNotice").textContent = "Public JSON copied.";
    } catch {
      payload.focus();
      payload.select();
      element("contributionNotice").textContent = "Copy the selected JSON with your keyboard.";
    }
  }
}
