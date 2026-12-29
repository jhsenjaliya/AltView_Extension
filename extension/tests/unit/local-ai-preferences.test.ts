import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import { preferencesFromStoredValue, STORAGE_KEYS } from "../../src/shared/storage";
import { LOCAL_AI_PORT_NAME } from "../../src/shared/local-ai-protocol";

describe("local AI overview preferences and manifest", () => {
  it("sets default values for Local AI Overview preferences", () => {
    expect(DEFAULT_PREFERENCES.googleSearchLocalAiOverview).toBe(true);
    expect(DEFAULT_PREFERENCES.googleSearchLocalAiKeepWarmMode).toBe("always");
    expect(DEFAULT_PREFERENCES.googleSearchLocalAiKeepWarmMinutes).toBe(10);
    expect(DEFAULT_PREFERENCES.googleSearchLocalAiCacheTtlMinutes).toBe(60);
    expect(DEFAULT_PREFERENCES.googleSearchKnowledgePanelMode).toBe("above");
  });

  it("normalizes valid and invalid Local AI Overview preferences", () => {
    const valid = preferencesFromStoredValue({
      googleSearchLocalAiOverview: false,
      googleSearchLocalAiKeepWarmMode: "interval",
      googleSearchLocalAiKeepWarmMinutes: 25,
      googleSearchLocalAiCacheTtlMinutes: 30,
      googleSearchKnowledgePanelMode: "keep-only",
    });
    expect(valid.googleSearchLocalAiOverview).toBe(false);
    expect(valid.googleSearchLocalAiKeepWarmMode).toBe("interval");
    expect(valid.googleSearchLocalAiKeepWarmMinutes).toBe(25);
    expect(valid.googleSearchLocalAiCacheTtlMinutes).toBe(30);
    expect(valid.googleSearchKnowledgePanelMode).toBe("keep-only");

    const invalid = preferencesFromStoredValue({
      googleSearchLocalAiOverview: "yes" as unknown as boolean,
      googleSearchLocalAiKeepWarmMode: "bogus" as unknown as "always",
      googleSearchLocalAiKeepWarmMinutes: -5,
      googleSearchLocalAiCacheTtlMinutes: 99999,
      googleSearchKnowledgePanelMode: "invalid" as unknown as "above",
    });
    expect(invalid.googleSearchLocalAiOverview).toBe(true);
    expect(invalid.googleSearchLocalAiKeepWarmMode).toBe("always");
    expect(invalid.googleSearchLocalAiKeepWarmMinutes).toBe(1);
    expect(invalid.googleSearchLocalAiCacheTtlMinutes).toBe(1440);
    expect(invalid.googleSearchKnowledgePanelMode).toBe("above");
  });

  it("exposes local search log storage key and port name", () => {
    expect(STORAGE_KEYS.LOCAL_SEARCH_LOG).toBe("altview_local_search_log");
    expect(LOCAL_AI_PORT_NAME).toBe("altview-local-ai-overview");
  });

  it("declares history only in optional_permissions", () => {
    const manifestPath = path.resolve(__dirname, "../../manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      permissions: string[];
      optional_permissions?: string[];
    };
    expect(manifest.permissions).not.toContain("history");
    expect(manifest.optional_permissions).toContain("history");
  });
});
