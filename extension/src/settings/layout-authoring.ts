import { authoringUrl, type EditorStatus } from "../shared/layout-authoring";
import { aiEditsToAnswer, type AiEdit } from "../shared/layout-ai-edits";
import { ensureSiteAccess, siteOriginPattern } from "../shared/site-permissions";
import { renderCreateStatus } from "./create-status";
import { aiAvailability, suggestEdits } from "./layout-ai";

interface Reply {
  ok: boolean;
  state?: EditorStatus;
  reason?: string;
}

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export function initializeLayoutAuthoring(activeTab?: () => { id: number; url: string } | null): void {
  const start = element<HTMLButtonElement>("createAltView");
  if (!start || !chrome.tabs?.query) return;
  const enhance = element<HTMLElement>("createAltViewEnhance");
  const selection = element<HTMLSelectElement>("createAltViewScope");
  const scopeField = element<HTMLElement>("createAltViewScopeField");
  const label = element<HTMLElement>("createAltViewLabel");
  const prompt = element<HTMLTextAreaElement>("createAltViewPrompt");
  const suggest = element<HTMLButtonElement>("createAltViewSuggest");
  const keep = element<HTMLElement>("createAltViewReview");
  let tabId: number | null = null;
  let tabUrl: string | undefined;
  let state: EditorStatus | undefined;
  let pickedPreview: EditorStatus | undefined;
  let request: AbortController | null = null;
  let refreshing = false;
  let starting = false;
  const notify = () => start.dispatchEvent(new Event("altview-editor-status", { bubbles: true }));
  let modelReady = false;
  let lastAsk = 0;
  let wasActive = false;
  let pollTimer: number | null = null;

  const syncPolling = (active: boolean) => {
    if (active && pollTimer === null) {
      pollTimer = window.setInterval(() => void refresh().catch(() => {}), 650);
    } else if (!active && pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  // The status line is shared with layout-library.ts; this is its transient message.
  const show = (text: string) => {
    start.dataset.transient = text;
    renderCreateStatus();
  };

  async function send(command: string, args = {}, target = tabId): Promise<Reply | undefined> {
    if (target === null) return undefined;
    try {
      return await chrome.tabs.sendMessage(target, { channel: "altview-authoring", command, ...args }, { frameId: 0 });
    } catch {
      return undefined;
    }
  }

  function reflect(): void {
    enhance.hidden = !state?.active;
    // "Apply to" only matters while the page has a selection.
    const selected = selection.options[0];
    selected.disabled = !state?.selection;
    selected.textContent = state?.selection ? "Selected element " + state.selection : "Selected element";
    scopeField.hidden = !state?.selection;
    if (selected.disabled) selection.value = "page";

    if (state?.active && state.askRequest !== lastAsk) {
      lastAsk = state.askRequest;
      if (lastAsk > 0) prompt.focus();
    } else if (!state?.active) lastAsk = 0;
    pickedPreview = state?.preview ? state : undefined;
    keep.hidden = !pickedPreview;
    suggest.disabled = !modelReady || !!request || !prompt.value.trim() || !!pickedPreview;
    start.disabled = starting || !!state?.active || start.dataset.blocked === "true";
    label.textContent = state?.active ? "Editing on the page" : start.dataset.label || "Create layout";
    // A message about the last editing session is stale once the editor closes.
    if (wasActive && !state?.active && !starting) show("");
    wasActive = !!state?.active;
    syncPolling(Boolean(state?.active));
    // The library picks the same layout for this page as the editor does.
    const similar = JSON.stringify(state?.similar ?? []);
    if (start.dataset.similar !== similar) {
      start.dataset.similar = similar;
      notify();
    }
    const editing = String(starting || !!state?.active);
    if (start.dataset.editing !== editing) {
      start.dataset.editing = editing;
      notify();
    }
    renderCreateStatus();
  }

  async function refresh(): Promise<void> {
    if (refreshing || starting || document.hidden) return;
    refreshing = true;
    try {
      const selected = activeTab?.();
      const tab = selected ? await chrome.tabs.get(selected.id) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      const id = tab?.id ?? null;
      if (id !== tabId || tabUrl !== tab?.url) {
        request?.abort();
        pickedPreview = undefined;
        show("");
      }
      tabId = id;
      tabUrl = tab?.url;
      if (tabUrl && !authoringUrl(tabUrl)) {
        state = undefined;
        reflect();
        start.disabled = true;
        show("Open a regular website to create a layout.");
        return;
      }
      const next = (await send("status"))?.state;
      // A poll sent before a preview, keep or revert can answer after it: revisions only grow within
      // a session, so an older snapshot must not replace the newer state those replies set.
      if (next && state && next.session === state.session && next.revision < state.revision) return;
      if (next?.session !== state?.session || next?.revision !== state?.revision) request?.abort();
      state = next;
      reflect();
    } finally {
      refreshing = false;
    }
  }

  async function closeConfiguration(windowId: number): Promise<void> {
    try {
      // getContexts reports windowId -1 for the global panel in current Chrome.
      // The active page tab gives us the actual browser window to close.
      if (chrome.sidePanel?.close) {
        await chrome.sidePanel.close({ windowId });
      } else {
        const contexts = await chrome.runtime.getContexts?.({
          contextTypes: ["SIDE_PANEL"], documentUrls: [location.href],
        });
        if (contexts?.length) window.close();
      }
    } catch {
      show("Creation mode is on. Close the Configuration Center to see the full page.");
    }
  }

  start.addEventListener("click", async () => {
    // "Edit on page" on a saved layout names it; the plain button always starts a new one.
    const layout = start.dataset.editLayout || undefined;
    show("");
    starting = true;
    reflect();
    try {
      const selected = activeTab?.();
      const tab = selected ? await chrome.tabs.get(selected.id) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      if (typeof tab?.id !== "number") {
        show("Open a website and try again.");
        return;
      }
      if (!tab.url) {
        show("Click the AltView toolbar icon on this tab to allow access, then try again.");
        return;
      }
      const parsed = authoringUrl(tab.url);
      if (!parsed) {
        show("Open a regular website to create a layout.");
        return;
      }
      if (!await ensureSiteAccess([siteOriginPattern(parsed)])) {
        show("Allow AltView access to " + parsed.hostname + " to create and replay layouts on this site.");
        return;
      }
      tabId = tab.id;
      tabUrl = tab.url;
      // Start the editor in the top frame of the page the user chose.
      if (!await send("status")) {
        await chrome.scripting.executeScript({ target: { tabId }, files: ["authoring.js"] });
      }
      const opened = await send("start", { url: tab.url, ...(layout ? { layout } : {}) });
      if (!opened?.ok) {
        show(opened?.reason ?? "Reload the page and try again.");
        return;
      }
      state = opened.state;
      reflect();
      await closeConfiguration(tab.windowId);
    } catch {
      show("Could not open the page editor. Reload the page and check AltView’s site access in Chrome.");
    } finally {
      starting = false;
      reflect();
    }
  });

  async function preview(edits: AiEdit[], origin: EditorStatus, target: number | null, scope: string): Promise<void> {
    const result = await send("preview", {
      edits: aiEditsToAnswer(edits), revision: origin.revision, session: origin.session, scope,
    }, target);
    if (target !== tabId || tabUrl === undefined || state?.session !== origin.session) return;
    pickedPreview = result?.ok ? result.state : undefined;
    if (result?.state) state = result.state;
    show(result?.ok ? "Previewed on the page. Keep the change or revert it." : result?.reason ?? "The page has changed.");
    reflect();
  }

  suggest.addEventListener("click", async () => {
    if (!state || request || pickedPreview) return;
    // The status poll is throttled while the page, not this panel, is in front: read the editor's
    // current selection and revision now, so the request matches what the user sees.
    const fresh = (await send("status"))?.state;
    if (fresh && fresh.session === state?.session) {
      state = fresh;
      reflect();
    }
    if (!state?.active || request || pickedPreview) return;
    const context = state;
    const target = tabId;
    const scope = selection.value;
    const controller = new AbortController();
    request = controller;
    reflect();
    show("Preparing on-device AI…");
    try {
      const result = await suggestEdits(
        prompt.value.trim().slice(0, 1000), scope === "selection" ? context.selection : null,
        controller.signal, (amount) => show("Downloading Chrome’s local model · " + amount + "%"),
      );
      if (controller.signal.aborted || target !== tabId || context.session !== state?.session) return;
      if ("edits" in result) await preview(result.edits, context, target, scope);
      else show(result.reason);
    } catch {
      if (!controller.signal.aborted) show("Chrome could not run on-device AI. Use the toolbar on the page instead.");
    } finally {
      if (request === controller) request = null;
      reflect();
    }
  });

  prompt.addEventListener("input", () => { request?.abort(); reflect(); });
  selection.addEventListener("change", () => { request?.abort(); reflect(); });

  for (const action of ["keep", "revert"] as const) {
    element(action === "keep" ? "createAltViewKeep" : "createAltViewRevert").onclick = async () => {
      if (!pickedPreview) return;
      const result = await send(action, { revision: pickedPreview.revision, session: pickedPreview.session });
      pickedPreview = undefined;
      if (result?.state) state = result.state;
      show(result?.ok ? action === "keep" ? "Kept in the draft. Save on the page when ready." : "Preview reverted." :
        result?.reason ?? "The page has changed.");
      reflect();
    };
  }
  function refreshModel(): void {
    void aiAvailability().then((value) => {
      modelReady = value !== "unavailable";
      element("createAltViewAIStatus").textContent = modelReady ?
        value === "available" ? "On-device AI ready." : "Chrome may download its local model when you first ask." :
        "On-device AI unavailable on this browser or device.";
      reflect();
    }).catch(() => {
      element("createAltViewAIStatus").textContent = "On-device AI unavailable on this browser or device.";
    });
  }

  const triggerRefresh = () => { void refresh().catch(() => {}); };
  chrome.tabs.onActivated?.addListener(triggerRefresh);
  chrome.tabs.onUpdated?.addListener((updatedTabId, changeInfo) => {
    if ((tabId === null || updatedTabId === tabId) && (changeInfo.url || changeInfo.status === "complete")) {
      triggerRefresh();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) triggerRefresh();
  });
  window.addEventListener("pagehide", () => {
    request?.abort();
    syncPolling(false);
  });
  window.addEventListener("focus", () => {
    refreshModel();
    triggerRefresh();
  });
  triggerRefresh();
  refreshModel();
}
