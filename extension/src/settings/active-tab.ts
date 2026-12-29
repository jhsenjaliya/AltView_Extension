function latestHttpTab(tabs: chrome.tabs.Tab[]): chrome.tabs.Tab | undefined {
  return tabs
    .filter((tab) => typeof tab.url === "string" && /^https?:\/\//i.test(tab.url))
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
}

/**
 * The tab the settings are about. Chrome hides a tab's address without access to it, so a front tab with
 * no address still counts (a toolbar click can reveal it). Opened as a tab rather than the side panel,
 * the settings page is itself the front tab, and is skipped by id since its address may be hidden too.
 */
export async function findTargetTab(): Promise<chrome.tabs.Tab | undefined> {
  const selfId = (await chrome.tabs.getCurrent?.())?.id;
  const isOther = (tab: chrome.tabs.Tab): boolean => selfId === undefined || tab.id !== selfId;
  const isTarget = (tab: chrome.tabs.Tab | undefined): boolean =>
    Boolean(tab) && isOther(tab!) && (tab!.url === undefined || /^https?:\/\//i.test(tab!.url));

  const [focused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (isTarget(focused)) return focused;
  const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (isTarget(current)) return current;
  const windowTabs = await chrome.tabs.query({ lastFocusedWindow: true });
  return latestHttpTab(windowTabs.filter(isOther)) ?? focused ?? current;
}
