import type { AssistContentCard, FallbackMode } from "./types";

interface LocalContentInput {
  pageTitle: string;
  query: string;
  fallbackMode: FallbackMode;
}

function summarizeContext(pageTitle: string, query: string): string {
  if (query.trim().length > 0) {
    return query.trim();
  }

  return pageTitle.trim() || "this page";
}

export function buildLocalAssistCard(input: LocalContentInput): AssistContentCard {
  const context = summarizeContext(input.pageTitle, input.query);
  const type = input.fallbackMode === "none" ? "calendar" : input.fallbackMode;
  let title: string;
  let body: string;
  let sourceLabel: string | undefined;

  switch (input.fallbackMode) {
    case "calendar":
      title = "Next calendar focus";
      body = `Plan the next 30 minutes around: ${context}.`;
      break;
    case "reminder":
      title = "Quick reminder";
      body = `Capture one action item from ${context} before switching tabs.`;
      break;
    case "image":
      title = "Visual break";
      body = "Take a short visual pause. (Local image mode placeholder)";
      break;
    case "reddit":
      title = "Reddit pulse";
      body = `Check one relevant subreddit thread for: ${context}.`;
      break;
    case "google_news":
      title = "Google News brief";
      body = `Scan top headlines connected to: ${context}.`;
      break;
    case "x_news":
      title = "X trending news";
      body = `Check trend context on X for: ${context}.`;
      break;
    case "weather":
      title = "Weather setup needed";
      body = `Add your weather location and OpenWeather key to show live weather for ${context}.`;
      sourceLabel = "setup";
      break;
    case "latest_news":
      title = "News setup needed";
      body = "Add a News API key to display live headlines in this space.";
      sourceLabel = "setup";
      break;
    case "joke":
      title = "Daily joke";
      body = "Why do browsers love whitespace? Because it leaves room for better ideas.";
      break;
    case "quote":
      title = "Quick quote";
      body = "\"Small, consistent improvements compound faster than big occasional changes.\"";
      break;
    case "photo_day":
      title = "Photo of the day";
      body = "Add a NASA API key to show today’s featured image and summary.";
      sourceLabel = "setup";
      break;
    case "market":
      title = "Market watch";
      body = "Configure an asset id and currency to show a live crypto price here.";
      sourceLabel = "setup";
      break;
    case "history":
      title = "Today in history";
      body = "Historical highlights for today will appear here when the API is reachable.";
      break;
    case "ads":
      title = "Ad slot ready";
      body = "Add your ads client and slot ids to wire monetized content into this panel.";
      sourceLabel = "setup";
      break;
    case "none":
      title = "Light assist";
      body = `Review ${context} and continue with your current task.`;
      break;
  }

  return {
    id: `local-${type}-${Date.now()}`,
    type,
    source: "local",
    title,
    body,
    sourceLabel,
    generatedAt: new Date().toISOString(),
  };
}
