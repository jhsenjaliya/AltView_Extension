import {
  REDDIT_ACCESS_KEY,
  REDDIT_HOST_PERMISSION,
  REDDIT_SCRIPT_ID,
  redditLayoutKey,
  type EditorStatus,
  type Enhancement,
} from "../shared/layout-authoring";
import { aiAvailability, suggestEnhancement } from "./layout-ai";

interface Reply {
  ok: boolean;
  state?: EditorStatus;
  reason?: string;
}

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export function initializeLayoutAuthoring(): void {
  const start = element<HTMLButtonElement>("createAltView");
  if (!start || !chrome.tabs?.query || !chrome.permissions) return;
  const status = element<HTMLElement>("createAltViewStatus");
  const enhance = element<HTMLElement>("createAltViewEnhance");
  const selection = element<HTMLSelectElement>("createAltViewScope");
  const prompt = element<HTMLTextAreaElement>("createAltViewPrompt");
  const suggest = element<HTMLButtonElement>("createAltViewSuggest");
  const manage = element<HTMLElement>("createAltViewManage");
  const keep = element<HTMLElement>("createAltViewReview");
  const original = element<HTMLButtonElement>("createAltViewOriginal");
  const mode = element<HTMLButtonElement>("createAltViewEnhanceMode");
  let tabId: number | null = null;
  let tabUrl: string | undefined;
  let state: EditorStatus | undefined;
  let pickedPreview: EditorStatus | undefined;
  let request: AbortController | null = null;
  let refreshing = false;
  let starting = false;
  let modelReady = false;

  const show = (text: string) => { status.textContent = text; };

  async function send(command: string, args = {}, target = tabId): Promise<Reply | undefined> {
    if (target === null) return undefined;
    try {
      return await chrome.tabs.sendMessage(target, { channel: "altview-authoring", command, ...args }, { frameId: 0 });
    } catch {
      return undefined;
    }
  }

  function reflect(): void {
    manage.hidden = !state?.saved && !state?.active;
    mode.hidden = !state?.active;
    original.hidden = !state?.saved || !!state.active;
    original.textContent = state?.original ? "Use saved layout" : "Use original Reddit";
    enhance.hidden = !state?.active || state.mode !== "enhance";
    const selected = selection.options[0];
    selected.disabled = !state?.selection;
    selected.textContent = state?.selection ? "Selected element " + state.selection : "Pick an element on the page";
    if (selected.disabled) selection.value = "page";
    pickedPreview = state?.preview ? state : undefined;
    keep.hidden = !pickedPreview;
    suggest.disabled = !modelReady || !!request || !prompt.value.trim() || !!pickedPreview;
    start.disabled = starting || !!state?.active;
    start.textContent = state?.active ? "Creation mode is on" : "Create AltView";
  }

  async function refresh(): Promise<void> {
    if (refreshing || starting || document.hidden) return;
    refreshing = true;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const id = tab?.id ?? null;
      if (id !== tabId || tabUrl !== tab?.url) {
        request?.abort();
        pickedPreview = undefined;
        show("");
      }
      tabId = id;
      tabUrl = tab?.url;
      if (tabUrl && !redditLayoutKey(tabUrl)) {
        state = undefined;
        reflect();
        start.disabled = true;
        show("Open a Reddit community feed to create a layout.");
        return;
      }
      const next = (await send("status"))?.state;
      if (next?.session !== state?.session || next?.revision !== state?.revision) request?.abort();
      state = next;
      reflect();
    } finally {
      refreshing = false;
    }
  }

  async function registerReddit(): Promise<void> {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [REDDIT_SCRIPT_ID] });
    if (!existing.length) {
      try {
        await chrome.scripting.registerContentScripts([{
          id: REDDIT_SCRIPT_ID,
          matches: [REDDIT_HOST_PERMISSION],
          js: ["authoring.js"],
          runAt: "document_idle",
          persistAcrossSessions: true,
        }]);
      } catch (error) {
        if (!(await chrome.scripting.getRegisteredContentScripts({ ids: [REDDIT_SCRIPT_ID] })).length) throw error;
      }
    }
    await chrome.storage.local.set({ [REDDIT_ACCESS_KEY]: true });
  }

  start.addEventListener("click", async () => {
    starting = true;
    reflect();
    try {
      const isFixture = tabUrl && new URL(tabUrl).hostname === "127.0.0.1" && redditLayoutKey(tabUrl);
      // Request directly from this click. Before a host grant Chrome may omit the tab URL.
      if (!isFixture && !await chrome.permissions.request({ origins: [REDDIT_HOST_PERMISSION] })) {
        show("Allow access to www.reddit.com to create a layout.");
        return;
      }
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (typeof tab?.id !== "number" || (tabId !== null && tab.id !== tabId) || !tab.url || !redditLayoutKey(tab.url)) {
        show("Open a Reddit community feed, then click Create AltView.");
        return;
      }
      tabId = tab.id;
      tabUrl = tab.url;
      if (!isFixture) await registerReddit();
      if (!await send("status")) {
        await chrome.scripting.executeScript({ target: { tabId }, files: ["authoring.js"] });
      }
      const opened = await send("start");
      state = opened?.state;
      show(opened?.ok ? "Pick an element on the Reddit page to start." :
        opened?.reason ?? "The page editor could not open. Reload the Reddit feed and try again.");
    } catch {
      show("The page editor could not open. Reload the Reddit feed and try again.");
    } finally {
      starting = false;
      reflect();
    }
  });

  mode.addEventListener("click", async () => {
    const result = await send("enhance");
    if (result?.state) state = result.state;
    reflect();
    if (!enhance.hidden) prompt.focus();
  });

  original.addEventListener("click", async () => {
    const result = await send("set-original", { original: !state?.original });
    show(result?.ok ? "View updated." : "The view could not be changed.");
    await refresh();
  });

  async function preview(edit: Enhancement, origin: EditorStatus, target: number | null, scope: string): Promise<void> {
    const result = await send("preview", {
      enhancement: edit, revision: origin.revision, session: origin.session, scope,
    }, target);
    if (target !== tabId || tabUrl === undefined || state?.session !== origin.session) return;
    pickedPreview = result?.ok ? result.state : undefined;
    if (result?.state) state = result.state;
    show(result?.ok ? "Previewed on the page. Keep the change or revert it." : result?.reason ?? "The page has changed.");
    reflect();
  }

  suggest.addEventListener("click", async () => {
    if (!state || request || pickedPreview) return;
    const context = state;
    const target = tabId;
    const scope = selection.value;
    const controller = new AbortController();
    request = controller;
    reflect();
    show("Preparing on-device AI…");
    try {
      const result = await suggestEnhancement(
        prompt.value.trim().slice(0, 1000), scope === "selection" ? context.selection : null,
        controller.signal, (amount) => show("Downloading Chrome’s local model · " + amount + "%"),
      );
      if (controller.signal.aborted || target !== tabId || context.session !== state?.session) return;
      if ("enhancement" in result) await preview(result.enhancement, context, target, scope);
      else show(result.reason);
    } catch {
      if (!controller.signal.aborted) show("Chrome could not run on-device AI. Manual enhancements are available below.");
    } finally {
      if (request === controller) request = null;
      reflect();
    }
  });

  prompt.addEventListener("input", () => { request?.abort(); reflect(); });
  selection.addEventListener("change", () => { request?.abort(); reflect(); });

  const manual = (kind: "headings" | "emphasis") => {
    request?.abort();
    if (state && !pickedPreview) void preview({ kind }, state, tabId, selection.value);
  };
  element("createAltViewIndex").onclick = () => manual("headings");
  element("createAltViewEmphasis").onclick = () => manual("emphasis");
  element("createAltViewNote").onclick = () => {
    request?.abort();
    const text = prompt.value.trim();
    if (!text || text.length > 320) {
      show("Enter up to 320 characters for the note.");
    } else if (state && !pickedPreview) {
      void preview({ kind: "note", text }, state, tabId, selection.value);
    }
  };

  for (const action of ["keep", "revert"] as const) {
    element(action === "keep" ? "createAltViewKeep" : "createAltViewRevert").onclick = async () => {
      if (!pickedPreview) return;
      const result = await send(action, { revision: pickedPreview.revision, session: pickedPreview.session });
      pickedPreview = undefined;
      if (result?.state) state = result.state;
      show(result?.ok ? action === "keep" ? "Kept in the draft. Finish on the page when ready." : "Preview reverted." :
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

  window.setInterval(() => void refresh().catch(() => {}), 650);
  window.addEventListener("pagehide", () => request?.abort());
  window.addEventListener("focus", refreshModel);
  void refresh().catch(() => {});
  refreshModel();
}
