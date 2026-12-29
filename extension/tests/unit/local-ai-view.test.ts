import { describe, expect, it, vi } from "vitest";
import { LocalAiOverviewView, type LocalAiViewCallbacks } from "../../src/content/local-ai-view";
import type { SerpResult } from "../../src/shared/local-ai-protocol";

function createCallbacks(): LocalAiViewCallbacks {
  return {
    onGenerate: vi.fn(),
    onRegenerate: vi.fn(),
    onRetryWithoutHistory: vi.fn(),
    onFollowUp: vi.fn(),
    onStop: vi.fn(),
    onHide: vi.fn(),
    onOpenSettings: vi.fn(),
    onCitationClick: vi.fn(),
  };
}

describe("LocalAiOverviewView", () => {
  const sampleResults: SerpResult[] = [
    { index: 1, title: "Vitest Guide", url: "https://vitest.dev", domain: "vitest.dev", snippet: "Fast." },
    { index: 2, title: "Jest Docs", url: "https://jestjs.io", domain: "jestjs.io", snippet: "Classic." },
  ];

  it("says it stopped when stopped before any text arrived", () => {
    const doc = document.implementation.createHTMLDocument("Google");
    const view = new LocalAiOverviewView(doc, createCallbacks());
    view.beginOverviewStream("Loading…");
    view.finishOverviewStream();

    expect(view.root.querySelector(".altview-local-ai-body")?.textContent).toContain("Stopped.");
  });

  it("renders safe markdown-lite DOM with zero script or img injection from untrusted output", () => {
    const doc = document.implementation.createHTMLDocument("Google");
    const cbs = createCallbacks();
    const view = new LocalAiOverviewView(doc, cbs);
    doc.body.appendChild(view.root);

    view.beginOverviewStream();
    view.updateOverviewText(
      `<img src=x onerror=alert(1)> **Vitest** is faster [1].\n- Supports <script>evil()</script> ESM [2]`,
      sampleResults,
    );

    expect(view.root.querySelector("script")).toBeNull();
    expect(view.root.querySelector("img")).toBeNull();
    expect(view.root.querySelector("strong")?.textContent).toBe("Vitest");
    expect(view.root.querySelector("ul li")?.textContent).toContain("<script>evil()</script>");

    const citeButtons = Array.from(view.root.querySelectorAll<HTMLButtonElement>(".altview-local-ai-cite"));
    expect(citeButtons.map((b) => b.textContent)).toEqual(["1", "2"]);
    citeButtons[0]!.click();
    expect(cbs.onCitationClick).toHaveBeenCalledWith(1);
  });

  it("renders context disclosure, retry without history, and Chrome history settings link", () => {
    const doc = document.implementation.createHTMLDocument("Google");
    const cbs = createCallbacks();
    const view = new LocalAiOverviewView(doc, cbs);
    doc.body.appendChild(view.root);

    view.setContextSummary(
      6,
      [{ label: "vitest config", source: "search-log" }],
      false,
      true,
    );

    const toggle = view.root.querySelector<HTMLButtonElement>(".altview-local-ai-context-toggle")!;
    expect(toggle.textContent).toBe("Context ▸");
    expect(view.root.querySelector(".altview-local-ai-header")?.contains(toggle)).toBe(true);
    expect(Array.from(view.root.querySelectorAll("button")).some((b) => b.textContent === "Hide")).toBe(false);
    toggle.click();
    expect(toggle.textContent).toBe("Context ▾");

    const buttons = Array.from(view.root.querySelectorAll<HTMLButtonElement>(".altview-local-ai-link-btn"));
    const retryBtn = buttons.find((b) => b.textContent === "Retry without history")!;
    const histBtn = buttons.find((b) => b.textContent?.includes("Include Chrome history"))!;
    retryBtn.click();
    histBtn.click();
    expect(cbs.onRetryWithoutHistory).toHaveBeenCalledTimes(1);
    expect(cbs.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("handles follow-up submission, stop during streaming, manual/downloadable prompts, and destroy", () => {
    const doc = document.implementation.createHTMLDocument("Google");
    const cbs = createCallbacks();
    const view = new LocalAiOverviewView(doc, cbs);
    doc.body.appendChild(view.root);

    view.renderDownloadablePrompt();
    const enableBtn = view.root.querySelector<HTMLButtonElement>(".altview-local-ai-primary-btn")!;
    expect(enableBtn.textContent).toBe("Enable in Settings");
    enableBtn.click();
    expect(cbs.onOpenSettings).toHaveBeenCalledTimes(1);

    view.renderManualPrompt();
    view.root.querySelector<HTMLButtonElement>(".altview-local-ai-primary-btn")!.click();
    expect(cbs.onGenerate).toHaveBeenCalledTimes(1);

    view.beginOverviewStream();
    view.finishOverviewStream();

    const input = view.root.querySelector<HTMLInputElement>(".altview-local-ai-chat-input")!;
    const form = view.root.querySelector<HTMLFormElement>(".altview-local-ai-chat-form")!;
    input.value = "   ";
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(cbs.onFollowUp).not.toHaveBeenCalled();

    input.value = "What about coverage?";
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(cbs.onFollowUp).toHaveBeenCalledWith("What about coverage?");

    view.appendFollowUpUser("What about coverage?");
    const stopBtn = Array.from(view.root.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent === "Stop",
    )!;
    expect(stopBtn.hidden).toBe(false);
    stopBtn.click();
    expect(cbs.onStop).toHaveBeenCalledTimes(1);

    view.destroy();
    expect(doc.body.querySelector("[data-altview-local-ai]")).toBeNull();
  });

  it("reserves 10-15 lines of body space and strips leading 'Local AI Overview:' prefixes", () => {
    const doc = document.implementation.createHTMLDocument("Google");
    const cbs = createCallbacks();
    const view = new LocalAiOverviewView(doc, cbs);
    doc.body.appendChild(view.root);

    const styleEl = doc.getElementById("altview-local-ai-overview-styles");
    expect(styleEl?.textContent).toContain("min-height: 312px;");

    view.beginOverviewStream();
    for (const sample of [
      "Local AI Overview: Solar panels lower your electric bill [1].",
      "**Local AI Overview:**\nSolar panels lower your electric bill [1].",
      "## AI Overview:\nSolar panels lower your electric bill [1].",
    ]) {
      view.updateOverviewText(sample, sampleResults);
      view.finishOverviewStream();
      expect(view.root.querySelector(".altview-local-ai-body")?.textContent).toBe(
        "Solar panels lower your electric bill 1.",
      );
    }
  });

  it("renders the follow-up bar as a Google-style 'Ask anything' pill with active send state", () => {
    const doc = document.implementation.createHTMLDocument("Google");
    const cbs = createCallbacks();
    const view = new LocalAiOverviewView(doc, cbs);
    doc.body.appendChild(view.root);

    const styleText = doc.getElementById("altview-local-ai-overview-styles")?.textContent ?? "";
    expect(styleText).toContain("border-radius: 28px;");
    expect(styleText).toContain(".altview-local-ai-chat-form:focus-within");
    expect(styleText).toContain(".altview-local-ai-send-btn");

    view.beginOverviewStream();
    view.finishOverviewStream();

    const input = view.root.querySelector<HTMLInputElement>(".altview-local-ai-chat-input")!;
    const sendBtn = view.root.querySelector<HTMLButtonElement>(".altview-local-ai-send-btn")!;
    const form = view.root.querySelector<HTMLFormElement>(".altview-local-ai-chat-form")!;

    expect(input.placeholder).toBe("Ask anything");
    expect(sendBtn.classList.contains("altview-local-ai-send-btn--ready")).toBe(false);

    input.value = "How much does installation cost?";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(sendBtn.classList.contains("altview-local-ai-send-btn--ready")).toBe(true);

    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(cbs.onFollowUp).toHaveBeenCalledWith("How much does installation cost?");
    expect(sendBtn.classList.contains("altview-local-ai-send-btn--ready")).toBe(false);
  });
});
