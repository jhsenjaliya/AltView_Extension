export const VEDAPATH_ORIGIN = "https://vedapath.app";
export const UPANISHAD_BOOK_PATH = /^\/(?:[a-z]{2,3}(?:-[a-z]+)?|hinglish)\/upanishads\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/iu;
// Include index pages so the content runtime can follow in-site verse links.
export const TAITTIRIYA_BOOK_PATH = /^\/(?:[a-z]{2,3}(?:-[a-z]+)?|hinglish)\/upanishads\/taittiriya(?:\/\d+(?:\/\d+\.\d+(?:\/\d+\.\d+\.\d+)?)?)?\/?$/iu;
export const TAITTIRIYA_VERSE_PATH = /\/\d+\/\d+\.\d+\/\d+\.\d+\.\d+\/?$/u;
export const VEDAPATH_ADAPTER_ID = "vedapath-verse";

export const vedapathSite = {
  domain: new URL(VEDAPATH_ORIGIN).hostname,
  alternateView: {
    description: "Show word meanings on Upanishad book lists and a line-by-line study view on Taittiriya verses.",
    tags: ["Verse study"],
    adapterIds: [VEDAPATH_ADAPTER_ID],
  },
};
