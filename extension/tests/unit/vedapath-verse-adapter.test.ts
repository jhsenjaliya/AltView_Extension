import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VedapathVerseAdapter } from "../../src/sites/vedapath/verse-adapter";

const lines = [
  ["यश्छन्दसामृषभो विश्वरूपः ।", "यः छन्दसाम् ऋषभः विश्वरूपः"],
  ["छन्दोभ्योऽध्यमृतात्सम्बभूव ।", "छन्दोभ्यः अधि अमृतात् सम्बभूव"],
  ["स मेन्द्रो मेधया स्पृणोतु ।", "सः मे इन्द्रः मेधया स्पृणोतु"],
  ["अमृतस्य देव धारणो भूयासम् ।", "अमृतस्य देव धारणः भूयासम्"],
  ["शरीरं मे विचर्षणम् ।", "शरीरम् मे विचर्षणम्"],
  ["जिह्वा मे मधुमत्तमा ।", "जिह्वा मे मधुमत्तमा"],
  ["कर्णाभ्यां भूरिविश्रुवम् ।", "कर्णाभ्याम् भूरि-विश्रुवम्"],
  ["ब्रह्मणः कोशोऽसि मेधया पिहितः ।", "ब्रह्मणः कोशः असि मेधया पिहितः"],
  ["श्रुतं मे गोपाय ॥१॥", "श्रुतम् मे गोपाय"],
];
const words = lines.flatMap(([, words]) => words.split(" "));

describe("VedaPath verse view", () => {
  const adapter = new VedapathVerseAdapter();

  beforeEach(() => {
    document.body.innerHTML = `<main>
      <div data-verse-section="sanskrit"><p class="devanagari-text">${lines.map(([text]) => text).join(" ")}</p></div>
      <div data-verse-section="padapatha"><p class="upanishad-padapatha">${words.join(" । ")} ।</p></div>
      <div data-verse-section="translation">Translation</div>
      <div data-verse-section="word_by_word"><span class="section-label">Word by Word</span><div class="word-grid">${words.map((word) => `
        <div class="word-card"><span class="word-sanskrit">${word}</span><span class="word-tooltip">Word detail</span></div>`).join("")}</div></div>
      <div data-verse-section="sandhi_notes"><ul><li>यश्छन्दसाम् = यः + छन्दसाम्</li><li>कोशोऽसि = कोशः + असि</li></ul></div>
    </main>`;
  });

  afterEach(() => {
    adapter.restore();
    adapter.setInvalidationHandler(null);
    vi.unstubAllGlobals();
  });

  it("keeps word cards clickable in line order and restores the source sections", () => {
    const originalOrder = [...document.querySelectorAll("main > div")];
    const originalCard = document.querySelector<HTMLElement>(".word-card")!;
    const originalClick = vi.fn();
    originalCard.addEventListener("click", originalClick);

    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    const rendered = [...document.querySelectorAll(".altview-verse-line")];
    expect(rendered.map((line) => line.firstElementChild?.textContent)).toEqual(lines.map(([text]) => text));
    expect(rendered[0].nextElementSibling).toBe(originalCard);
    expect(rendered[0].querySelector(".altview-verse-split")?.textContent).toBe("यः । छन्दसाम् । ऋषभः । विश्वरूपः ।");
    expect(originalCard.closest("[data-verse-section]")?.nextElementSibling).toBe(originalOrder[2]);
    expect(originalOrder[2].nextElementSibling).toBe(originalOrder[4]);
    originalCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(originalClick).toHaveBeenCalledOnce();

    adapter.restore();
    expect([...document.querySelectorAll("main > div")]).toEqual(originalOrder);
    expect(document.querySelector(".altview-verse-line")).toBeNull();
    expect(originalCard.hasAttribute("tabindex")).toBe(false);
  });

  it("leaves the source layout in place when a gloss or a Sandhi Note disagrees with Padapatha", () => {
    const gloss = document.querySelector(".word-sanskrit")!;
    gloss.textContent = "असि";
    expect(adapter.probe(document).status).toBe("ineligible");
    gloss.textContent = words[0];
    document.querySelector("li")!.textContent = "यश्छन्दसाम् = यः + असि";
    expect(adapter.probe(document).status).toBe("ineligible");
    expect(document.querySelector(".altview-verse-line")).toBeNull();
  });

  it("waits until after load and an idle callback before reading the client page", () => {
    let finishIdle: IdleRequestCallback | undefined;
    const requestIdle = vi.fn((callback: IdleRequestCallback) => {
      finishIdle = callback;
      return 1;
    });
    vi.stubGlobal("requestIdleCallback", requestIdle);
    const onInvalidate = vi.fn();
    adapter.setInvalidationHandler(onInvalidate);
    const readiness = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    try {
      expect(adapter.probe(document).status).toBe("ineligible");
      expect(requestIdle).not.toHaveBeenCalled();
      window.dispatchEvent(new Event("load"));
      expect(requestIdle).toHaveBeenCalledOnce();
      expect(adapter.probe(document).status).toBe("ineligible");
      finishIdle?.({ didTimeout: false, timeRemaining: () => 5 });
      expect(onInvalidate).toHaveBeenCalledOnce();
      expect(adapter.probe(document).status).toBe("eligible");
    } finally {
      readiness.mockRestore();
    }
  });

  it("limits the alternate view to the requested Hindi verse", () => {
    const url = "https://vedapath.app/hi/upanishads/taittiriya/1/1.4/1.4.1";
    expect(adapter.matches(new URL(url))).toBe(true);
    expect(adapter.matches(new URL(`${url}0`))).toBe(false);
    expect(adapter.matches(new URL(url.replace("/hi/", "/en/")))).toBe(false);
  });
});
