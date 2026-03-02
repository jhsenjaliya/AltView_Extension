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

  if (input.fallbackMode === "calendar") {
    return {
      id: `local-calendar-${Date.now()}`,
      title: "Next calendar focus",
      body: `Plan the next 30 minutes around: ${context}.`,
      source: "local",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "reminder") {
    return {
      id: `local-reminder-${Date.now()}`,
      title: "Quick reminder",
      body: `Capture one action item from ${context} before switching tabs.`,
      source: "local",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "image") {
    return {
      id: `local-image-${Date.now()}`,
      title: "Visual break",
      body: "Take a short visual pause. (Local image mode placeholder)",
      source: "local",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "reddit") {
    return {
      id: `local-reddit-${Date.now()}`,
      title: "Reddit pulse",
      body: `Check one relevant subreddit thread for: ${context}.`,
      source: "local",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "google_news") {
    return {
      id: `local-google-news-${Date.now()}`,
      title: "Google News brief",
      body: `Scan top headlines connected to: ${context}.`,
      source: "local",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "x_news") {
    return {
      id: `local-x-news-${Date.now()}`,
      title: "X trending news",
      body: `Check trend context on X for: ${context}.`,
      source: "local",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "weather") {
    return {
      id: `local-weather-${Date.now()}`,
      title: "Weather setup needed",
      body: `Add your weather location and OpenWeather key to show live weather for ${context}.`,
      source: "local",
      sourceLabel: "setup",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "latest_news") {
    return {
      id: `local-latest-news-${Date.now()}`,
      title: "News setup needed",
      body: "Add a News API key to display live headlines in this space.",
      source: "local",
      sourceLabel: "setup",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "joke") {
    return {
      id: `local-joke-${Date.now()}`,
      title: "Daily joke",
      body: "Why do browsers love whitespace? Because it leaves room for better ideas.",
      source: "local",
      sourceLabel: "local",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "quote") {
    return {
      id: `local-quote-${Date.now()}`,
      title: "Quick quote",
      body: "\"Small, consistent improvements compound faster than big occasional changes.\"",
      source: "local",
      sourceLabel: "local",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "photo_day") {
    return {
      id: `local-photo-day-${Date.now()}`,
      title: "Photo of the day",
      body: "Add a NASA API key to show today’s featured image and summary.",
      source: "local",
      sourceLabel: "setup",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "market") {
    return {
      id: `local-market-${Date.now()}`,
      title: "Market watch",
      body: "Configure an asset id and currency to show a live crypto price here.",
      source: "local",
      sourceLabel: "setup",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "history") {
    return {
      id: `local-history-${Date.now()}`,
      title: "Today in history",
      body: "Historical highlights for today will appear here when the API is reachable.",
      source: "local",
      sourceLabel: "local",
      generatedAt: new Date().toISOString(),
    };
  }

  if (input.fallbackMode === "ads") {
    return {
      id: `local-ads-${Date.now()}`,
      title: "Ad slot ready",
      body: "Add your ads client and slot ids to wire monetized content into this panel.",
      source: "local",
      sourceLabel: "setup",
      generatedAt: new Date().toISOString(),
    };
  }

  return {
    id: `local-note-${Date.now()}`,
    title: "Light assist",
    body: `Review ${context} and continue with your current task.`,
    source: "local",
    generatedAt: new Date().toISOString(),
  };
}
