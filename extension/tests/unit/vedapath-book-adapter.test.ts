import { afterEach, expect, it, vi } from "vitest";
import { VedapathBookAdapter } from "../../src/sites/vedapath/book-adapter";

const path = "/hi/upanishads/adhwayataraka";
const source = `<!doctype html><div data-verse-section="word_by_word"><div class="word-grid"><div class="word-card">
  <span class="word-sanskrit" lang="sa-Latn">atha</span><span class="word-english">now</span>
</div></div></div>`;
const card = (url: string, sanskrit: string) => `<a class="upanishad-shloka-card" href="${url}">
  <p class="shloka-card-sanskrit">${sanskrit}</p><p class="shloka-card-translation">Original translation</p>
</a>`;

const adapter = new VedapathBookAdapter();
afterEach(() => {
  adapter.restore();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

function mountBook() {
  history.replaceState(null, "", `${path}#shlokas`);
  document.body.innerHTML = `<section id="shlokas"><div class="upanishad-shlokas-grid">
    ${card(`https://vedapath.app${path}/1`, "अथ ॥१॥")}
    ${card(`https://vedapath.app${path}/2`, "इति …")}
    ${card(`https://example.com${path}/3`, "सत्यम् ॥३॥")}
  </div></section>`;
  const cards = [...document.querySelectorAll<HTMLAnchorElement>(".upanishad-shloka-card")];
  let intersection: IntersectionObserverCallback | undefined;
  const observer = {
    observe: vi.fn(),
    unobserve: vi.fn(),
    disconnect: vi.fn(),
  };
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe = observer.observe;
    unobserve = observer.unobserve;
    disconnect = observer.disconnect;
  });
  const makeVisible = (target: Element) => intersection?.([
    { target, isIntersecting: true } as IntersectionObserverEntry,
  ], observer as unknown as IntersectionObserver);
  expect(adapter.apply(document, adapter.probe(document))).toBe(true);
  return { cards, observer, makeVisible };
}

it("loads full linked verses lazily and inserts the glossary before the original translation", async () => {
  const { cards: [full, truncated, external], observer, makeVisible } = mountBook();
  const fetchMock = vi.fn(async () => new Response(source, { headers: { "Content-Type": "text/html" } }));
  vi.stubGlobal("fetch", fetchMock);
  expect(observer.observe.mock.calls).toEqual([[full]]);
  expect(fetchMock).not.toHaveBeenCalled();
  const translation = full.querySelector(".shloka-card-translation");
  makeVisible(full);
  await vi.waitFor(() => expect(full.querySelector(".altview-verse-glossary-word")?.textContent).toBe("athanow"));
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(full.href, expect.objectContaining({ redirect: "error" }));
  expect(translation?.previousElementSibling?.className).toBe("altview-verse-glossary");
  expect(translation?.textContent).toBe("Original translation");
  expect(full.querySelector("button")).toBeNull();
  expect(truncated.querySelector(".altview-verse-glossary")).toBeNull();
  expect(external.querySelector(".altview-verse-glossary")).toBeNull();
  adapter.restore();
  expect(full.querySelector(".altview-verse-glossary")).toBeNull();
  expect(observer.disconnect).toHaveBeenCalledOnce();
});

it("ignores a pending glossary result after restore", async () => {
  const { cards: [full], makeVisible } = mountBook();
  let finish: ((response: Response) => void) | undefined;
  let signal: AbortSignal | undefined;
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    signal = init.signal ?? undefined;
    return new Promise<Response>((resolve) => { finish = resolve; });
  });
  makeVisible(full);
  adapter.restore();
  expect(signal?.aborted).toBe(true);
  finish?.(new Response(source, { headers: { "Content-Type": "text/html" } }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(full.querySelector(".altview-verse-glossary")).toBeNull();
});
