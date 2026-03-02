import type { ContentType } from "./types";

type RotatingContentType = Exclude<ContentType, "remote">;

const DAYPART_PRIORITY: Record<string, RotatingContentType[]> = {
  morning: ["weather", "history", "quote", "calendar", "latest_news"],
  midday: ["latest_news", "market", "weather", "history", "reminder"],
  evening: ["joke", "quote", "photo_day", "latest_news", "image"],
  night: ["quote", "photo_day", "history", "joke", "image"],
};

const DEFAULT_ROTATION: RotatingContentType[] = [
  "calendar",
  "reminder",
  "image",
  "reddit",
  "google_news",
  "x_news",
  "weather",
  "latest_news",
  "joke",
  "quote",
  "photo_day",
  "market",
  "history",
  "ads",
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
  const nonRemote = enabledContentTypes.filter(
    (type): type is RotatingContentType => type !== "remote",
  );
  if (nonRemote.length === 0) {
    return "remote";
  }

  const enabledSet = new Set(nonRemote);
  const daypart = resolveDaypart(date);
  const preferred = DAYPART_PRIORITY[daypart].filter((type) => enabledSet.has(type));
  if (preferred.length > 0) {
    return preferred[0];
  }

  const ranked = [
    ...DEFAULT_ROTATION,
    ...nonRemote,
  ].filter((type, index, array) => array.indexOf(type) === index && enabledSet.has(type));

  if (ranked.length === 1) {
    return ranked[0];
  }

  const rotationIndex = Math.floor(date.getHours() / 2) + date.getDay();
  return ranked[rotationIndex % ranked.length];
}
