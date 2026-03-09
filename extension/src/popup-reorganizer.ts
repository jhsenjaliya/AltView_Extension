/**
 * Popup logic for the Google Search Results Reorganizer.
 * Communicates with the content script via chrome.tabs.sendMessage.
 */

interface ReorganizerStatus {
  ok: boolean;
  enabled: boolean;
  itemsMoved: number;
  active: boolean;
}

const statusDot = document.getElementById("statusDot") as HTMLElement;
const statusLabel = document.getElementById("statusLabel") as HTMLElement;
const toggleSwitch = document.getElementById("toggleSwitch") as HTMLInputElement;
const itemsCount = document.getElementById("itemsCount") as HTMLElement;
const refreshBtn = document.getElementById("refreshBtn") as HTMLElement;
const mainContent = document.getElementById("main-content") as HTMLElement;
const notGoogleEl = document.getElementById("not-google") as HTMLElement;

function updateUI(enabled: boolean, itemsMoved: number, active: boolean): void {
  toggleSwitch.checked = enabled;

  if (active && enabled) {
    statusDot.classList.remove("inactive");
    statusLabel.textContent = "Active";
  } else {
    statusDot.classList.add("inactive");
    statusLabel.textContent = enabled ? "Inactive" : "Disabled";
  }

  itemsCount.textContent = String(itemsMoved);
}

function showNotGooglePage(): void {
  mainContent.style.display = "none";
  notGoogleEl.style.display = "block";
}

async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] ?? null;
}

function isGoogleSearchUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname.includes("google.com") &&
      parsed.pathname.startsWith("/search")
    );
  } catch {
    return false;
  }
}

async function sendToTab(
  tabId: number,
  message: Record<string, unknown>,
): Promise<ReorganizerStatus | null> {
  try {
    const response = await chrome.tabs.sendMessage(tabId, message);
    return (response as ReorganizerStatus) ?? null;
  } catch {
    return null;
  }
}

async function init(): Promise<void> {
  const tab = await getActiveTab();

  if (!tab?.id || !isGoogleSearchUrl(tab.url)) {
    showNotGooglePage();
    return;
  }

  const tabId = tab.id;

  // Get current status
  const status = await sendToTab(tabId, { type: "REORGANIZER_GET_STATUS" });

  if (!status?.ok) {
    // Content script not responding — might not be a Google Search page
    showNotGooglePage();
    return;
  }

  updateUI(status.enabled, status.itemsMoved, status.active);

  // Toggle handler
  toggleSwitch.addEventListener("change", async () => {
    const response = await sendToTab(tabId, { type: "REORGANIZER_TOGGLE" });
    if (response?.ok) {
      updateUI(response.enabled, response.itemsMoved, response.enabled);
    }
  });

  // Refresh handler
  refreshBtn.addEventListener("click", async () => {
    const response = await sendToTab(tabId, { type: "REORGANIZER_REFRESH" });
    if (response?.ok) {
      itemsCount.textContent = String(response.itemsMoved);
    }
  });
}

void init();
