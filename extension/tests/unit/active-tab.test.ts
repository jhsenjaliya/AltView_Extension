import { afterEach, describe, expect, it, vi } from "vitest";
import { findTargetTab } from "../../src/settings/active-tab";

type Tab = { id: number; active: boolean; url?: string; lastAccessed?: number };

function installTabs(tabs: Tab[], selfId?: number) {
  (globalThis as unknown as { chrome: unknown }).chrome = {
    tabs: {
      getCurrent: vi.fn(async () => (selfId === undefined ? undefined : { id: selfId })),
      query: vi.fn(async (query: { active?: boolean }) => tabs.filter((tab) => !query.active || tab.active)),
    },
  };
}

describe("findTargetTab", () => {
  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it("takes the front tab in the side panel, even while its address is hidden", async () => {
    installTabs([{ id: 1, active: false, url: "https://old.example/" }, { id: 2, active: true }]);
    expect((await findTargetTab())?.id).toBe(2);
  });

  it("opened as a tab, skips itself and takes the most recently used website", async () => {
    installTabs([
      { id: 1, active: false, url: "https://older.example/", lastAccessed: 1 },
      { id: 2, active: false, url: "https://newer.example/", lastAccessed: 2 },
      { id: 3, active: true },
    ], 3);
    expect((await findTargetTab())?.id).toBe(2);
  });
});
