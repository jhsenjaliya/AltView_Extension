import { authoringUrl } from "../shared/layout-authoring";
import { CONTRIBUTION_REPOSITORY, createLayoutContribution, githubContributionUrl } from "../shared/layout-contribution";
import {
  layoutSiteUrl, listSavedLayouts, loadSavedPage, type PageView, type SavedLayoutEntry,
} from "../shared/saved-layouts";
import { renderCreateStatus } from "./create-status";
import type { SitePreferencesController } from "./site-preferences";

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function tag(label: string, style = ""): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = "site-view-tag " + style;
  span.textContent = label;
  return span;
}

function button(label: string, action: () => void, icon?: string): HTMLButtonElement {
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
    node.classList.add("icon-action");
    node.title = label;
    node.setAttribute("aria-label", label);
  } else {
    node.append(label);
  }
  node.addEventListener("click", action);
  return node;
}

type ActiveTab = { id: number; url: string };
type LoadedPage = Awaited<ReturnType<typeof loadSavedPage>>;

export class LayoutLibrary {
  private entries: SavedLayoutEntry[] = [];
  private current: (LoadedPage & { tab: ActiveTab }) | null = null;
  private generation = 0;
  private busy = false;
  private reviewed: SavedLayoutEntry | null = null;
  private reviewTrigger: HTMLElement | null = null;
  private contributionPath = "";
  private renderedCards = "";

  constructor(
    private readonly sites: SitePreferencesController,
    private readonly activeTab: () => ActiveTab | null,
  ) {
    element("layoutUseOriginal").onclick = () => void this.setView(this.choice, true);
    element("layoutUseAltView").onclick = () => void this.setView(this.choice, false);
    element("layoutChooseBuiltIn").onclick = () => void this.setView("built-in", false);
    element("contributionName").oninput = () => this.updateReview();
    element("contributionCopy").onclick = () => void this.copyContribution();
    element("contributionClose").onclick = () => this.closeReview(true);
    element("layoutContribution").addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.closeReview(true);
    });
    document.addEventListener("altview-editor-status", () => this.render());
    chrome.storage?.onChanged.addListener((changes, area) => {
      if (area === "local" && Object.keys(changes).some((key) => /^altview_(url|reddit)_layout:/.test(key))) {
        void this.refresh();
      }
    });
  }

  async refresh(): Promise<void> {
    const generation = ++this.generation;
    const tab = this.activeTab();
    try {
      const [values, page] = await Promise.all([
        chrome.storage.local.get(null),
        tab && authoringUrl(tab.url) ? loadSavedPage(tab.url) : null,
      ]);
      if (generation !== this.generation) return;
      this.current = tab && page ? { ...page, tab } : null;
      this.entries = listSavedLayouts(values);
      if (tab && page?.layout && !this.entries.some((entry) => entry.key === page.key)) {
        const address = layoutSiteUrl(tab.url);
        const domain = this.sites.currentDomain;
        if (address && domain) {
          this.entries.push({ key: page.key, url: address.href, domain, layout: page.layout, enabled: page.customEnabled });
          if (page.key === page.pageKey && !page.indexed) {
            void chrome.runtime.sendMessage({
              type: "ALTVIEW_LAYOUT_SETTINGS", action: "index", url: tab.url, tabId: tab.id,
            }).catch(() => {});
          }
        }
      }
      this.sites.setLayoutDomains(new Set(this.entries.map(({ domain }) => domain)));
      this.render();
    } catch {
      if (generation === this.generation) this.status("Could not load saved layouts. Reopen Configuration Center to try again.");
    }
  }

  private get onCurrentDomain(): boolean {
    const tab = this.activeTab();
    return Boolean(this.current && tab?.id === this.current.tab.id && tab.url === this.current.tab.url &&
      this.sites.selectedDomain === this.sites.currentDomain);
  }

  private get choice(): PageView["choice"] {
    if (!this.current?.layout) return "built-in";
    return this.current.view?.choice ?? "custom";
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
    const entries = this.entries.filter((entry) => entry.domain === selected ||
      (current && entry.key === this.current?.key));
    const view = this.current?.view;
    const customActive = siteOn && this.choice === "custom" && Boolean(this.current?.layout) && this.current?.customEnabled === true;
    const bundledActive = builtIn && builtInEnabled && !view?.paused && (!view || this.choice === "built-in");
    const originalActive = !enabled || Boolean(view?.paused) || (!customActive && !bundledActive);
    const hasChoice = Boolean(this.current?.layout || builtIn);

    element("layoutDomainBuiltIn").hidden = !builtIn;
    element("layoutDomainYours").hidden = !entries.length;
    element("builtInLayoutScope").hidden = !builtIn;
    element("builtInLayoutActive").hidden = !current || originalActive || !bundledActive || customActive || this.editing;
    element("builtInLayoutActions").hidden = !current || !builtIn || !builtInEnabled || (!originalActive && bundledActive && !customActive);
    element<HTMLButtonElement>("layoutChooseBuiltIn").disabled = this.busy || !enabled || this.editing;
    element("currentLayoutContext").hidden = !current || (!hasChoice && !view?.paused);
    element("layoutBrowsing").hidden = !this.current || current || !selected;
    this.renderCreate(current, siteOn);

    if (current && this.current) {
      const address = layoutSiteUrl(this.current.tab.url);
      element("currentLayoutAddress").textContent = address ? address.host + address.pathname : this.sites.currentDomain;
      const original = element<HTMLButtonElement>("layoutUseOriginal");
      const altView = element<HTMLButtonElement>("layoutUseAltView");
      original.setAttribute("aria-pressed", String(originalActive && !this.editing));
      altView.setAttribute("aria-pressed", String(!originalActive && !this.editing));
      original.disabled = this.busy || !enabled || this.editing;
      altView.disabled = original.disabled || !siteOn || (this.choice === "built-in" && !builtInEnabled);
      element("currentLayoutStatus").textContent = !enabled ? "AltView is disabled." : !siteOn ? "AltView is off for this website." : this.editing ?
        "Editing on the current page." : originalActive ? "Showing the original website." :
        customActive ? "Showing " + this.current.layout?.name : "Showing the built-in view.";
    }

    const list = element("savedLayoutList");
    list.hidden = entries.length === 0;
    // Card buttons also depend on the site switch and on whether Create is blocked.
    const signature = JSON.stringify([entries, current ? this.current?.key : null, customActive,
      enabled, this.editing, this.busy, siteOn, element("createAltView").dataset.blocked ?? ""]);
    if (signature === this.renderedCards) return;
    this.renderedCards = signature;
    const focusedId = (document.activeElement as HTMLElement | null)?.dataset.layoutAction;
    list.replaceChildren(...entries.map((entry) => this.card(entry, current && entry.key === this.current?.key, enabled && customActive)));
    if (focusedId) Array.from(list.querySelectorAll<HTMLButtonElement>("button"))
      .find((control) => control.dataset.layoutAction === focusedId)?.focus();
    if (this.reviewed && !entries.some((entry) => entry.key === this.reviewed?.key &&
        JSON.stringify(entry.layout) === JSON.stringify(this.reviewed.layout))) this.closeReview();
  }

  /**
   * "Create a layout" is always visible. A page holds one saved layout (keyed by page), so on a page
   * that already has one the button edits it rather than starting a second one.
   */
  private renderCreate(onCurrentPage: boolean, siteOn: boolean): void {
    const start = element<HTMLButtonElement>("createAltView");
    const hasLayout = onCurrentPage && Boolean(this.current?.layout);
    const reason = !this.current ? "Open a regular website to create a layout." :
      !onCurrentPage ? "Open a page on this site to create a layout." :
      !this.sites.enabled ? "Turn on AltView to create a layout." :
      !siteOn ? "AltView is off for this website. Turn it on in Site preferences to create a layout." : "";
    const label = hasLayout ? "Edit this page’s layout" : "Create layout";
    // layout-authoring.ts reads these when it refreshes the button state.
    start.dataset.blocked = reason ? "true" : "";
    start.dataset.label = label;
    // One status line: why the button is blocked, else a note about this page's layout.
    start.dataset.status = reason || (hasLayout ? "This page already has a layout. This edits it; it does not add another." :
      "Create a layout for this page.");
    if (!this.editing) {
      element("createAltViewLabel").textContent = label;
      start.disabled = Boolean(reason);
    }
    renderCreateStatus();
  }

  private card(entry: SavedLayoutEntry, isCurrent: boolean, currentActive: boolean): HTMLElement {
    const card = document.createElement("article");
    card.className = "layout-card";
    const title = document.createElement("h3");
    title.textContent = entry.layout.name;
    const address = document.createElement("span");
    address.className = "site-description";
    const url = new URL(entry.url);
    address.textContent = url.hostname + url.pathname;
    const tags = document.createElement("div");
    tags.className = "site-view-tags";
    const scope = entry.key.startsWith("altview_reddit_layout:") ? "Reddit feed" : isCurrent ? "This page" : "Specific page";
    tags.append(tag("Yours", "layout-tag-yours"), tag(scope));
    card.dataset.active = String(isCurrent && currentActive && !this.editing);
    if (card.dataset.active === "true") tags.append(tag("Active", "layout-tag-active"));
    if (!isCurrent && !entry.enabled) tags.append(tag("Paused"));
    card.append(title, address, tags);
    const actions = document.createElement("div");
    actions.className = "authoring-actions";
    const action = (id: string, label: string, run: () => void, icon?: string) => {
      const control = button(label, run, icon);
      control.dataset.layoutAction = entry.key + id;
      return control;
    };
    if (isCurrent) {
      if (!currentActive) {
        const use = action("use", "Use this layout", () => void this.setView("custom", false), "icon-play");
        use.disabled = this.busy || !this.sites.enabled || !this.siteOn || this.editing;
        actions.append(use);
      }
      const edit = action("edit", "Edit on page", () => element<HTMLButtonElement>("createAltView").click(), "icon-edit");
      edit.disabled = !this.sites.enabled || this.editing || element<HTMLButtonElement>("createAltView").dataset.blocked === "true";
      actions.append(edit);
    } else {
      const use = action("use", entry.enabled ? "Pause layout" : "Resume layout", () => void this.mutate(entry, "enabled", {
        enabled: !entry.enabled,
      }), entry.enabled ? "icon-pause" : "icon-play");
      use.disabled = this.busy;
      actions.append(use);
    }
    const share = action("pr", "Submit as PR", () => this.openReview(entry, share), "icon-pr");
    const more = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "More";
    summary.setAttribute("aria-label", "More actions for " + entry.layout.name);
    const rename = action("rename", "Rename", () => this.showRename(card, entry));
    const remove = action("delete", "Delete", () => this.showDelete(card, entry));
    rename.disabled = remove.disabled = this.busy || (isCurrent && this.editing);
    const extra = document.createElement("div");
    extra.className = "authoring-actions";
    extra.append(rename, remove);
    more.append(summary, extra);
    actions.append(share, more);
    card.append(actions);
    return card;
  }

  private showRename(card: HTMLElement, entry: SavedLayoutEntry): void {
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

  private showDelete(card: HTMLElement, entry: SavedLayoutEntry): void {
    card.querySelector(".layout-confirm")?.remove();
    const box = document.createElement("div");
    box.className = "layout-confirm layout-review";
    const text = document.createElement("p");
    text.textContent = "Delete this saved layout?";
    const cancel = button("Cancel", () => box.remove());
    box.append(text, button("Delete layout", () => void this.mutate(entry, "delete")), cancel);
    card.append(box);
    cancel.focus();
  }

  private async setView(choice: PageView["choice"], paused: boolean): Promise<void> {
    if (!this.current || !this.onCurrentDomain || this.editing) return;
    const tab = this.current.tab;
    await this.write({ action: "view", url: tab.url, tabId: tab.id, view: { choice, paused } });
  }

  private async mutate(entry: SavedLayoutEntry, action: string, data = {}): Promise<void> {
    await this.write({ action, key: entry.key, expected: entry.layout, ...data });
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

  private openReview(entry: SavedLayoutEntry, trigger: HTMLElement): void {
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
      !data ? "This layout has no shareable changes." : data.omittedNotes ? "Personal notes were removed from the public file." : "";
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
