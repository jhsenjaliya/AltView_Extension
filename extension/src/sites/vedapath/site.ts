export const VEDAPATH_ORIGIN = "https://vedapath.app";
export const VEDAPATH_VERSE_PATH = "/hi/upanishads/taittiriya/1/1.4/1.4.1";
export const VEDAPATH_ADAPTER_ID = "vedapath-verse";

export const vedapathSite = {
  domain: new URL(VEDAPATH_ORIGIN).hostname,
  alternateView: {
    description: "Read Taittiriya Upanishad 1.4.1 with word splits and clickable meanings below each Sanskrit line.",
    tags: ["Verse study"],
    adapterIds: [VEDAPATH_ADAPTER_ID],
  },
};
