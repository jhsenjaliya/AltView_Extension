import { normalizeSiteDomain } from "../shared/domain-settings";
import { buildEarlyCssCache, earlyCssKey, readEarlySelectors } from "../shared/early-css";
import { healKey, readHealState, withoutView } from "../shared/heal-store";
import {
  REDDIT_HOST_PERMISSION, REDDIT_SCRIPT_ID, authoringUrl, editAnchors, legacyRedditLayoutKey, pageLayoutKey, readLayout,
  type SavedLayout,
} from "../shared/layout-authoring";
import {
  APPLIES_TO, indexEntryFor, listLayoutEntries, MAX_LAYOUTS_PER_SITE, MIGRATION_KEY, MIGRATION_VERSION, newLayoutId, planMigration,
  planPageMigration, readDescription, readLayoutRecord, readMigrationMarker, isDeletedPage, readSiteIndex, removeIndexEntry, shouldInjectAuthoring,
  siteIndexKey, upsertIndexEntry, withoutGhostIds, type AppliesTo, type LayoutEntry, type LayoutRecord, type SiteIndexEntry,
} from "../shared/layout-store";
import { isLayoutId, layoutSiteUrl, PAGE_VIEW_SUFFIX, readPageView } from "../shared/saved-layouts";
import { getUserPreferences } from "../shared/storage";
import { readPageMatch } from "../shared/page-kind";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const coreLayout = (layout: SavedLayout | null) => layout && {
  version: layout.version,
  name: layout.name,
  edits: layout.edits,
};
/** Compares user-authored fields so automatic metadata backfill never looks like a concurrent edit. */
const sameAuthoredLayout = (a: SavedLayout | null, b: SavedLayout | null) =>
  Boolean(a && b) && same(coreLayout(a), coreLayout(b));

export function installLayoutAuthoring(): void {
  let writes: Promise<unknown> = Promise.resolve();
  /** Runs one storage change at a time; a failure never blocks the next one. */
  function queue<T>(task: () => Promise<T>): Promise<T> {
    const run = writes.then(task);
    writes = run.catch(() => {});
    return run;
  }

  const storage = () => chrome.storage.local;

  /** A site's index without ids whose record is gone (an interrupted delete); the next write drops them. */
  async function liveIndex(key: string): Promise<SiteIndexEntry[]> {
    const index = readSiteIndex((await storage().get(key))[key]);
    return index.length ? withoutGhostIds(index, await storage().get(index.map(({ id }) => id))) : index;
  }

  /** A deleted view takes its repair state with it. The delete has already happened, so a failure here is not one. */
  async function clearHealShapes(domain: string, id: string): Promise<void> {
    try {
      const key = healKey(domain);
      const state = readHealState((await storage().get(key))[key]);
      const next = withoutView(state, id);
      if (Object.keys(next.shapes).length !== Object.keys(state.shapes).length) await storage().set({ [key]: next });
    } catch {
      // Orphaned shapes are harmless: nothing reads the shapes of a view that no longer exists.
    }
  }

  async function syncEarlyCss(domain: string): Promise<void> {
    try {
      const index = await liveIndex(siteIndexKey(domain));
      const records = index.length ? await storage().get(index.map(({ id }) => id)) : {};
      const cache = buildEarlyCssCache(listLayoutEntries(records));
      const key = earlyCssKey(domain);
      if (cache.entries.length) await storage().set({ [key]: cache });
      else await storage().remove(key);
    } catch {
      // Pre-paint CSS is a best-effort optimization; authoring.js still applies the layout.
    }
  }

  async function writeRecord(id: string, record: LayoutRecord, extra: Record<string, unknown> = {}): Promise<void> {
    const key = siteIndexKey(record.domain);
    const index = await liveIndex(key);
    await storage().set({
      [id]: record, [key]: upsertIndexEntry(index, indexEntryFor({ id, ...record })), ...extra,
    });
    await syncEarlyCss(record.domain);
  }

  // Older builds kept layouts under per-page and per-feed keys. Copy them to the current format
  // once; the marker makes later runs a no-op, so every entry point can ask for it.
  function ensureMigrated(): Promise<void> {
    return queue(async () => {
      const marker = (await storage().get(MIGRATION_KEY))[MIGRATION_KEY];
      if ((readMigrationMarker(marker)?.version ?? 0) >= MIGRATION_VERSION) return;
      const plan = planMigration(await storage().get(null));
      if (plan) await storage().set(plan.writes);
    }).catch(() => {});
  }

  /** Moves an older exact-page layout that had no recorded address, now that its page is open. */
  async function migratePage(href: string, key: string): Promise<boolean> {
    const site = layoutSiteUrl(href);
    const domain = site && normalizeSiteDomain(site.hostname);
    if (!domain) return false;
    return queue(async () => {
      const values = await storage().get([key, key + PAGE_VIEW_SUFFIX, key + ":original", MIGRATION_KEY, siteIndexKey(domain)]);
      const changes = planPageMigration(values, key, href);
      if (changes) await storage().set(changes);
      return changes !== null;
    });
  }

  // Older builds registered the Reddit script after a runtime grant. The manifest
  // now owns future injection; remove that registration when Chrome updates us.
  chrome.runtime.onInstalled.addListener(() => {
    void chrome.scripting?.unregisterContentScripts({ ids: [REDDIT_SCRIPT_ID] }).catch(() => {});
    void ensureMigrated();
  });

  // Tabs where authoring.js is known to be loaded, so route notifications aren't broadcast to every tab.
  const authoringTabs = new Set<number>();
  chrome.tabs.onRemoved?.addListener((tabId) => { authoringTabs.delete(tabId); });

  // The script loads when a saved layout could apply to the page, on any website. The static
  // Reddit script stays available for existing installations and feed profiles.
  chrome.tabs.onUpdated?.addListener((tabId, change, tab) => {
    if (!change.url && change.status !== "complete") return;
    const url = tab.url && authoringUrl(tab.url);
    const domain = url && normalizeSiteDomain(url.hostname);
    if (change.url && (authoringTabs.has(tabId) || (url && url.origin + "/*" === REDDIT_HOST_PERMISSION))) {
      void chrome.tabs.sendMessage(tabId, { type: "ALTVIEW_AUTHORING_ROUTE" }, { frameId: 0 }).catch(() => {});
    }
    if (!url || !domain) return;
    void (async () => {
      const indexKey = siteIndexKey(domain);
      let initial = await storage().get([indexKey, MIGRATION_KEY]);
      let marker = readMigrationMarker(initial[MIGRATION_KEY]);
      if (!marker) {
        await ensureMigrated();
        initial = await storage().get([indexKey, MIGRATION_KEY]);
        marker = readMigrationMarker(initial[MIGRATION_KEY]);
      }
      const index = readSiteIndex(initial[indexKey]);
      const hasSkipped = Boolean(marker?.skipped.length);
      // Fast path: no saved layouts on this domain and no skipped legacy pages to migrate.
      if (!index.length && !hasSkipped) return;

      const key = await pageLayoutKey(url.href);
      const maybePending = Boolean(marker?.skipped.includes(key));
      if (!maybePending && !shouldInjectAuthoring(index, key, false)) return;
      const batchKeys = [...new Set([key, ...index.map(({ id }) => id)])];
      const pageValues = await storage().get(batchKeys);
      const pending = maybePending && readLayout(pageValues[key]);
      const deleted = isDeletedPage(pageValues, key);
      if (!pending) {
        const live = withoutGhostIds(index, pageValues);
        if (!shouldInjectAuthoring(live, key, deleted)) return;
      }
      if ((await chrome.tabs.get(tabId)).url !== url.href) return;
      if (pending) await migratePage(url.href, key);
      if (url.origin + "/*" !== REDDIT_HOST_PERMISSION && !legacyRedditLayoutKey(url.href)) {
        authoringTabs.add(tabId);
        await chrome.scripting.executeScript({ target: { tabId }, files: ["authoring.js"] });
      }
    })().catch(() => {});
  });

  async function settings(message: Record<string, unknown>): Promise<Record<string, unknown>> {
    const action = message.action;
    if (action === "view") {
      const url = typeof message.url === "string" && authoringUrl(message.url);
      const domain = url && normalizeSiteDomain(url.hostname);
      if (!url || !domain) return { ok: false };
      const key = await pageLayoutKey(url.href);
      const tab = Number.isInteger(message.tabId) ? await chrome.tabs.get(message.tabId as number) : null;
      if (tab?.url !== url.href) return { ok: false };
      const view = readPageView(message.view);
      const indexKey = siteIndexKey(domain);
      const index = readSiteIndex((await storage().get(indexKey))[indexKey]);
      if (!view || (view.choice === "custom" && !index.length)) return { ok: false };
      const changes: Record<string, unknown> = { [key + PAGE_VIEW_SUFFIX]: view };
      if (view.layout) {
        const chosen = index.find((entry) => entry.id === view.layout);
        const record = readLayoutRecord((await storage().get(view.layout))[view.layout]);
        if (!chosen || !record) return { ok: false };
        // Choosing a paused layout on a page turns it back on.
        if (!record.enabled) {
          changes[view.layout] = { ...record, enabled: true };
          changes[indexKey] = upsertIndexEntry(index, { ...chosen, enabled: true });
        }
      }
      await storage().set(changes);
      return { ok: true };
    }

    const id = message.id;
    if (!isLayoutId(id)) return { ok: false };
    const record = readLayoutRecord((await storage().get(id))[id]);
    if (!record || !sameAuthoredLayout(record.layout, readLayout(message.expected))) {
      return { ok: false, reason: "The saved layout changed. Refresh and try again." };
    }
    const entry: LayoutEntry = { id, ...record };
    const indexKey = siteIndexKey(record.domain);
    const index = await liveIndex(indexKey);
    const viewKey = record.pageKey && record.pageKey + PAGE_VIEW_SUFFIX;
    const pageView = viewKey ? readPageView((await storage().get(viewKey))[viewKey]) : null;

    if (action === "rename") {
      const renamed = readLayout({ ...record.layout, name: message.name });
      if (!renamed) return { ok: false };
      await storage().set({ [id]: { ...record, layout: renamed } });
    } else if (action === "delete") {
      const rest = removeIndexEntry(index, id);
      const changes: Record<string, unknown> = {};
      // The page falls back to the built-in view, unless the user had chosen the original website
      // or other layouts can still show here; pausing it would turn off a site's built-in view.
      if (viewKey && pageView && (pageView.layout === id || (!pageView.layout && record.appliesTo === "page"))) {
        const others = rest.some((other) => other.enabled && (other.appliesTo !== "page" || other.pageKey === record.pageKey));
        changes[viewKey] = { choice: others ? pageView.choice : "built-in", paused: pageView.paused };
      }
      // The index goes first: if the worker dies in between, the record is still listed and can be
      // deleted again, whereas an index id without a record would count against the cap forever.
      if (rest.length) await storage().set({ ...changes, [indexKey]: rest });
      else {
        await storage().remove(indexKey);
        if (Object.keys(changes).length) await storage().set(changes);
      }
      await storage().remove(id);
      await clearHealShapes(record.domain, id);
      await syncEarlyCss(record.domain);
    } else if (action === "enabled" && typeof message.enabled === "boolean") {
      const changes: Record<string, unknown> = {
        [id]: { ...record, enabled: message.enabled }, [indexKey]: upsertIndexEntry(index, { ...indexEntryFor(entry), enabled: message.enabled }),
      };
      // Pausing or resuming a layout the page's own view points at (or one made for this page, when the
      // view names none) pauses and resumes that view. A built-in choice or another layout stays as chosen.
      if (viewKey && pageView?.choice === "custom" &&
          (pageView.layout === id || (!pageView.layout && record.appliesTo === "page"))) {
        changes[viewKey] = { ...pageView, paused: !message.enabled };
      }
      await storage().set(changes);
      await syncEarlyCss(record.domain);
    } else if (action === "describe") {
      const description = readDescription(message.description);
      const auto = message.auto === true;
      // A written description never gives way to a generated one.
      if (auto && (!description || record.description)) return { ok: true };
      const { description: _old, descriptionAuto: _wasAuto, ...rest } = record;
      const next: LayoutRecord = description ? { ...rest, description, ...(auto ? { descriptionAuto: true as const } : {}) } : rest;
      await storage().set({ [id]: next });
    } else if (action === "applies" && APPLIES_TO.includes(message.appliesTo as AppliesTo)) {
      const appliesTo = message.appliesTo as AppliesTo;
      if (appliesTo === "page" && !record.pageKey) return { ok: false, reason: "Open the page and save the layout there to make it page only." };
      await storage().set({
        [id]: { ...record, appliesTo }, [indexKey]: upsertIndexEntry(index, { ...indexEntryFor(entry), appliesTo }),
      });
      await syncEarlyCss(record.domain);
    } else {
      return { ok: false };
    }
    return { ok: true };
  }

  /**
   * Gives a saved view its fingerprints, baseline, and/or safe pre-paint CSS selectors without
   * overwriting edits saved elsewhere: re-reads the record and writes only missing fields.
   */
  async function backfill(message: Record<string, unknown>, sender: URL): Promise<Record<string, unknown>> {
    const id = message.id;
    const domain = normalizeSiteDomain(sender.hostname);
    if (!isLayoutId(id) || !domain) return { ok: false };
    const stored = (await storage().get(id))[id] as Record<string, unknown> | undefined;
    const record = readLayoutRecord(stored);
    if (!stored || !record || record.domain !== domain) return { ok: false };
    const sent = readLayout({
      ...record.layout,
      edits: message.edits,
      fingerprints: message.fingerprints,
      baseline: message.baseline,
      earlySelectors: message.earlySelectors,
    });
    if (!sent || !same(sent.edits, record.layout.edits)) return { ok: false };
    const layoutPatch: Record<string, unknown> = {};
    if (!record.layout.fingerprints && sent.fingerprints && sent.baseline) {
      const anchors = new Set(record.layout.edits.flatMap(editAnchors).map(({ signature }) => signature));
      if (anchors.size && Object.keys(sent.fingerprints).length === anchors.size) {
        layoutPatch.fingerprints = sent.fingerprints;
        layoutPatch.baseline = sent.baseline;
      }
    }
    const earlySelectors = !record.layout.earlySelectors ? readEarlySelectors(message.earlySelectors, record.layout.edits) : null;
    if (earlySelectors) layoutPatch.earlySelectors = earlySelectors;
    if (!Object.keys(layoutPatch).length) return { ok: false };
    await storage().set({
      [id]: { ...stored, layout: { ...(stored.layout as Record<string, unknown>), ...layoutPatch } },
    });
    if (earlySelectors) await syncEarlyCss(record.domain);
    return { ok: true };
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    const type = message?.type;
    if (type === "ALTVIEW_LAYOUT_SETTINGS") {
      if (sender.url?.split(/[?#]/, 1)[0] !== chrome.runtime.getURL("config.html")) return false;
      const run = message.action === "migrate" ? ensureMigrated().then(() => ({ ok: true })) :
        ensureMigrated().then(() => queue(() => settings(message)));
      void run.then(reply, () => reply({ ok: false }));
      return true;
    }
    if (type !== "ALTVIEW_AUTHORING_OPEN_PANEL" && type !== "ALTVIEW_AUTHORING_SAVE" &&
        type !== "ALTVIEW_AUTHORING_SCOPE" && type !== "ALTVIEW_AUTHORING_BACKFILL") return false;
    if (sender.frameId !== 0 || !sender.tab?.id || !sender.url) return false;
    const tabId = sender.tab.id;
    authoringTabs.add(tabId);
    const senderPage = authoringUrl(sender.url);
    if (!senderPage) return false;

    if (type === "ALTVIEW_AUTHORING_SCOPE") {
      void chrome.tabs.get(tabId).then(async (tab) => {
        const current = tab.url && authoringUrl(tab.url);
        if (!current || current.origin !== senderPage.origin || current.href !== message.url) return null;
        const key = await pageLayoutKey(current.href);
        await ensureMigrated();
        await migratePage(current.href, key);
        return { key, legacyKey: legacyRedditLayoutKey(current.href) };
      }).then(reply, () => reply(null));
      return true;
    }

    if (type === "ALTVIEW_AUTHORING_OPEN_PANEL") {
      // Opening must be the first operation in the click's message handler.
      void chrome.sidePanel.open({ windowId: sender.tab.windowId })
        .then(() => reply({ ok: true }), () => reply({ ok: false }));
      return true;
    }

    if (type === "ALTVIEW_AUTHORING_BACKFILL") {
      void ensureMigrated().then(() => queue(() => backfill(message, senderPage))).then(reply, () => reply({ ok: false }));
      return true;
    }

    void ensureMigrated().then(() => queue(async () => {
      const [tab, prefs] = await Promise.all([chrome.tabs.get(tabId), getUserPreferences()]);
      const current = tab.url && authoringUrl(tab.url);
      if (!current || current.origin !== senderPage.origin || current.href !== message.url || !prefs.enabled) {
        return { ok: false, reason: "This page is no longer active for authoring." };
      }
      let hasAccess = false;
      try {
        hasAccess = await chrome.permissions.contains({ origins: [current.protocol + "//" + current.hostname + "/*"] });
      } catch {
        hasAccess = false;
      }
      if (!hasAccess) {
        return { ok: false, reason: "AltView’s access to this site was removed." };
      }
      const site = layoutSiteUrl(current.href);
      const domain = site && normalizeSiteDomain(site.hostname);
      const layout = readLayout(message.layout);
      if (!site || !domain || !layout) return { ok: false, reason: "This layout could not be saved." };
      const appliesTo = message.appliesTo === undefined ? "page" : message.appliesTo;
      if (!APPLIES_TO.includes(appliesTo as AppliesTo)) return { ok: false, reason: "This layout could not be saved." };

      const key = await pageLayoutKey(current.href);
      const editing = message.id !== undefined;
      if (editing && !isLayoutId(message.id)) return { ok: false, reason: "This layout could not be saved." };
      const id = editing ? message.id as string : newLayoutId();
      const stored = (await storage().get(id))[id];
      const existing = editing ? readLayoutRecord(stored) : null;
      if (editing && (!existing || existing.domain !== domain)) {
        return { ok: false, reason: "That layout no longer exists. Create a new one instead." };
      }
      if (editing && !sameAuthoredLayout(existing!.layout, readLayout(message.expected))) {
        return { ok: false, reason: "The saved layout changed in another tab. Reopen the editor to use that version." };
      }
      const indexKey = siteIndexKey(domain);
      if (!editing && (await liveIndex(indexKey)).length >= MAX_LAYOUTS_PER_SITE) {
        return { ok: false, reason: "This website has too many layouts. Delete one first." };
      }
      const record: LayoutRecord = {
        layout, url: site.href, domain, appliesTo: appliesTo as AppliesTo, enabled: true, savedAt: Date.now(), pageKey: key,
      };
      if (existing?.legacyKey) record.legacyKey = existing.legacyKey;
      const match = readPageMatch(message.match) ?? existing?.match;
      if (match) record.match = match;
      // The editor sends the description field as the user left it; without one, the old one stays.
      const description = message.description === undefined ? existing?.description : readDescription(message.description);
      if (description) {
        record.description = description;
        if (existing?.descriptionAuto && description === existing.description) record.descriptionAuto = true;
      }
      await writeRecord(id, record, { [key + PAGE_VIEW_SUFFIX]: { choice: "custom", paused: false, layout: id } });
      return { ok: true, id };
    })).then(reply, () => reply({ ok: false, reason: "Chrome could not save the layout." }));
    return true;
  });
}
