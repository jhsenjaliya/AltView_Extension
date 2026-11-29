import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VedapathVerseAdapter } from "../../src/sites/vedapath/verse-adapter";
import { alignVerseWords, splitPadapatha, splitVerse, toDevanagari } from "../../src/sites/vedapath/verse-words";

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

  it("keeps an unmatched glossary in place while showing matched Padapatha", () => {
    for (const word of document.querySelectorAll(".word-sanskrit")) word.textContent = "असि";
    const glossary = document.querySelector('[data-verse-section="word_by_word"]')!;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.querySelectorAll('.altview-verse-line')).toHaveLength(9);
    expect(glossary.querySelectorAll('.altview-verse-line')).toHaveLength(0);
    expect(glossary.hasAttribute('data-altview-vedapath-source')).toBe(false);
    adapter.restore();
    document.querySelector('[data-verse-section="padapatha"]')!.remove();
    expect(adapter.probe(document).status).toBe("ineligible");
  });

  it("uses native word cards when Padapatha and Sandhi Notes are absent", () => {
    document.querySelector('[data-verse-section="padapatha"]')!.remove();
    document.querySelector('[data-verse-section="sandhi_notes"]')!.remove();
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(document.querySelectorAll('[data-altview-vedapath] .word-card')).toHaveLength(words.length);
  });

  it("handles grouped Padapatha and IAST glossary terms with an arrow Sandhi Note", () => {
    const verse = splitVerse("वर्णः स्वरः। इत्युक्तः शीक्षाध्यायः ॥१२॥");
    const padapatha = splitPadapatha("वर्णः । स्वरः । इति उक्तः । शीक्षा-अध्यायः ॥१२॥");
    const notes = ["इत्युक्तः → इति + उक्तः (i+u → yu)"];
    expect(verse).toEqual(["वर्णः स्वरः।", "इत्युक्तः शीक्षाध्यायः ॥१२॥"]);
    expect(alignVerseWords(verse, padapatha, notes)).toEqual([2, 5]);
    expect(alignVerseWords(verse, ["varṇaḥ", "svaraḥ", "iti", "uktaḥ", "śīkṣādhyāyaḥ"], notes)).toEqual([2, 5]);
  });

  it("keeps the third valli’s IAST glossary in order when it contains an extra particle", () => {
    const verse = splitVerse("भृगुर्वै वारुणिः वरुणं पितरमुपससार। अधीहि भगवो ब्रह्मेति। तस्मा एतत्प्रोवाच—अन्नं प्राणं चक्षुः श्रोत्रं मनो वाचमिति। तं होवाच—यतो वा इमानि भूतानि जायन्ते येन जातानि जीवन्ति यत्प्रयन्त्यभिसंविशन्ति तद्विजिज्ञासस्व तद्ब्रह्मेति। स तपोऽतप्यत। स तपस्तप्त्वा॥१॥");
    const glosses = "bhṛguḥ vai vāruṇiḥ varuṇam pitaram upasasāra adhīhi bhagavaḥ brahma iti tasmai etat provāca annam prāṇam ca cakṣuḥ śrotram manaḥ vācam iti tam ha uvāca yataḥ vā imāni bhūtāni jāyante yena jātāni jīvanti yat prayanti abhisaṃviśanti tat vijijñāsasva tat brahma iti saḥ tapaḥ atapyata saḥ tapaḥ taptvā".split(" ");
    const notes = ["bhṛgur vai → bhṛguḥ vai", "mano vācam → manaḥ vācam", "taṃ ho vāca → tam ha uvāca", "tapo 'tapyata → tapaḥ atapyata"];
    expect(alignVerseWords(verse, glosses, notes)).toEqual([6, 10, 21, 40, 43, 46]);
  });

  it("renders IAST headwords in Devanagari while retaining glossary meanings", () => {
    expect(toDevanagari("advaya-tāraka-upaniṣadam")).toBe("अद्वय-तारक-उपनिषदम्");
    expect(toDevanagari("bhṛguḥ — शान्तिः")).toBe("भृगुः — शान्तिः");
    const card = document.querySelector(".word-card")!;
    const term = card.querySelector<HTMLElement>(".word-sanskrit")!;
    term.textContent = "yaḥ";
    term.lang = "sa-Latn";
    card.querySelector(".word-tooltip")!.innerHTML = '<span class="tooltip-sanskrit">yaḥ<!-- -->:</span><span>who</span>';
    const title = card.querySelector(".tooltip-sanskrit")!;
    const originalTextNode = title.firstChild;
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    expect(term.textContent).toBe("यः");
    expect(term.lang).toBe("sa");
    expect(title.textContent).toBe("यः:");
    expect(title.firstChild).toBe(originalTextNode);
    expect(card.querySelector(".word-tooltip")!.textContent).toContain("who");
    adapter.restore();
    expect(term.textContent).toBe("yaḥ");
    expect(term.lang).toBe("sa-Latn");
  });

  it("rejects ambiguous boundaries and unrelated one-letter glosses", () => {
    expect(alignVerseWords(["अहम् ।", "अहम् ॥२॥"], ["अहम्", "अ", "अहम्"], [])).toBeNull();
    expect(alignVerseWords(["अ ॥"], ["इ"], [])).toBeNull();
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

  it("routes Taittiriya verses across vallis and locales", () => {
    const root = "https://vedapath.app";
    for (const path of ["/hi/upanishads/taittiriya/1/1.4/1.4.2", "/en/upanishads/taittiriya/2/2.1/2.1.1", "/sa/upanishads/taittiriya/3/3.1/3.1.1/"]) {
      expect(adapter.matches(new URL(path, root))).toBe(true);
    }
    expect(adapter.matches(new URL("/hi/upanishads/adhwayataraka/1", root))).toBe(false);
    expect(adapter.matches(new URL("/hi/upanishads/taittiriya/1/1.4/not-a-verse", root))).toBe(false);
  });
});
