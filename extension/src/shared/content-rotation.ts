import type { ContentType } from "./types";

const DAYPART_PRIORITY: Record<string, ContentType[]> = {
  morning: ["quote", "calendar", "google_news"],
  midday: ["google_news", "reminder", "calendar"],
  evening: ["joke", "quote", "image"],
  night: ["quote", "joke", "image"],
};

const DEFAULT_ROTATION: ContentType[] = [
  "calendar",
  "reminder",
  "image",
  "reddit",
  "google_news",
  "x_news",
  "joke",
  "quote",
];

function localHour(date: Date): number {
  return date.getHours();
}

export function resolveDaypart(date = new Date()): "morning" | "midday" | "evening" | "night" {
  const hour = localHour(date);
  if (hour >= 5 && hour < 11) {
    return "morning";
  }
  if (hour >= 11 && hour < 16) {
    return "midday";
  }
  if (hour >= 16 && hour < 21) {
    return "evening";
  }
  return "night";
}

export function selectRotatingContentType(
  enabledContentTypes: ContentType[],
  date = new Date(),
): ContentType {
  if (enabledContentTypes.length === 0) {
    return "calendar";
  }

  const enabledSet = new Set(enabledContentTypes);
  const daypart = resolveDaypart(date);
  const preferred = DAYPART_PRIORITY[daypart].filter((type) => enabledSet.has(type));
  if (preferred.length > 0) {
    return preferred[0];
  }

  const ranked = [
    ...DEFAULT_ROTATION,
    ...enabledContentTypes,
  ].filter((type, index, array) => array.indexOf(type) === index && enabledSet.has(type));

  if (ranked.length === 1) {
    return ranked[0];
  }

  const rotationIndex = Math.floor(date.getHours() / 2) + date.getDay();
  return ranked[rotationIndex % ranked.length];
}
