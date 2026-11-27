import type { UserPreferences } from "./types";
import { getDomainPreferences } from "./domain-settings";
export { matchesDomain } from "./domain-settings";

export function validateUrlPatterns(patterns: string[]): string | null {
  for (const [index, pattern] of patterns.entries()) {
    try {
      if (!pattern.trim()) {
        return `URL regex rule ${index + 1} must not be empty.`;
      }
      new RegExp(pattern);
    } catch {
      return `URL regex rule ${index + 1} is invalid. Use a JavaScript regex pattern without / delimiters or flags.`;
    }
  }
  return null;
}

export function isContentBoxAllowed(url: string, prefs: UserPreferences): boolean {
  if (!prefs.enabled || !prefs.myContentEnabled) {
    return false;
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const settings = getDomainPreferences(parsed.hostname, prefs);
    return settings.contentBoxesEnabled && (
      settings.contentBoxUrlPatterns.length === 0 ||
      settings.contentBoxUrlPatterns.some((pattern) => {
        try {
          return Boolean(pattern.trim()) && new RegExp(pattern).test(parsed.href);
        } catch {
          return false;
        }
      })
    );
  } catch {
    return false;
  }
}
