import { describe, expect, it, vi } from "vitest";
import {
  MAX_SITE_CSS_BYTES, MAX_SITE_JS_BYTES, desiredCss, domainCandidates, planUserScripts, readSiteCode, siteCssKey,
  siteScriptKey, syncUserScripts, userScriptsState, type UserScriptsApi,
} from "../../src/shared/advanced-code";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

const on = { ...DEFAULT_PREFERENCES, advancedEditing: true };

describe("advanced code gating", () => {
  it("is off by default", () => {
    expect(DEFAULT_PREFERENCES.advancedEditing).toBe(false);
    const stored = { [siteCssKey("example.com")]: { code: "a{color:red}", enabled: true } };
    expect(desiredCss("example.com", DEFAULT_PREFERENCES, stored)).toBe("");
    expect(desiredCss("example.com", on, stored)).toBe("a{color:red}");
  });

  it("stops when AltView or the site switch is off, but keeps the data", () => {
    const stored = { [siteCssKey("example.com")]: { code: "a{}", enabled: true } };
    expect(desiredCss("example.com", { ...on, enabled: false }, stored)).toBe("");
    const siteOff = { ...on, domainSettings: { "example.com": { alternateViewEnabled: false } } };
    expect(desiredCss("example.com", siteOff, stored)).toBe("");
    expect(stored[siteCssKey("example.com")].code).toBe("a{}");
  });

  it("applies parent domains first and skips disabled or empty entries", () => {
    const stored = {
      [siteCssKey("example.com")]: { code: "p{}", enabled: true },
      [siteCssKey("blog.example.com")]: { code: "c{}", enabled: true },
      [siteCssKey("x.blog.example.com")]: { code: "off{}", enabled: false },
    };
    expect(desiredCss("x.blog.example.com", on, stored)).toBe("p{}\nc{}");
    expect(domainCandidates("www.a.b.com")).toEqual(["a.b.com", "b.com"]);
    expect(domainCandidates("localhost")).toEqual(["localhost"]);
  });

  it("rejects malformed or oversized stored code", () => {
    expect(readSiteCode({ code: "x", enabled: true }, 10)).toEqual({ code: "x", enabled: true });
    expect(readSiteCode({ code: "x".repeat(11), enabled: true }, 10)).toBeNull();
    expect(readSiteCode({ code: 1, enabled: true }, 10)).toBeNull();
    expect(readSiteCode({ code: "é".repeat(MAX_SITE_CSS_BYTES / 2 + 1), enabled: true }, MAX_SITE_CSS_BYTES)).toBeNull();
    expect(MAX_SITE_JS_BYTES).toBe(65536);
  });
});

describe("user script plan", () => {
  const stored = {
    [siteScriptKey("example.com")]: { code: "1", enabled: true },
    [siteScriptKey("off.com")]: { code: "2", enabled: false },
    [siteScriptKey("blank.com")]: { code: "  ", enabled: true },
    [siteScriptKey("paused.com")]: { code: "3", enabled: true },
  };
  it("covers the domain and its subdomains, only when allowed", () => {
    const prefs = { ...on, domainSettings: { "paused.com": { alternateViewEnabled: false } } };
    expect(planUserScripts(prefs, stored)).toEqual([
      { id: "altview-user-script:example.com", matches: ["*://example.com/*", "*://*.example.com/*"], code: "1" },
    ]);
    expect(planUserScripts(DEFAULT_PREFERENCES, stored)).toEqual([]);
    expect(planUserScripts({ ...on, enabled: false }, stored)).toEqual([]);
  });
});

function fakeApi(existing: { id: string; matches?: string[]; js?: { code?: string }[] }[] = []) {
  const scripts = [...existing];
  const api = {
    getScripts: vi.fn(async () => scripts.map((s) => ({ ...s }))),
    register: vi.fn(async (items: { id: string; matches: string[]; js: { code: string }[] }[]) => { scripts.push(...items); }),
    unregister: vi.fn(async ({ ids }: { ids?: string[] } = {}) => {
      for (const id of ids ?? []) scripts.splice(scripts.findIndex((s) => s.id === id), 1);
    }),
  };
  return { api: api as unknown as UserScriptsApi, scripts, mock: api };
}

describe("syncUserScripts", () => {
  const plan = [{ id: "altview-user-script:a.com", matches: ["*://a.com/*", "*://*.a.com/*"], code: "go()" }];

  it("registers in the user script world and leaves foreign scripts alone", async () => {
    const { api, scripts, mock } = fakeApi([{ id: "other" }]);
    expect(await syncUserScripts(api, plan)).toBe(true);
    expect(mock.register).toHaveBeenCalledWith([expect.objectContaining({ id: plan[0].id, world: "USER_SCRIPT", js: [{ code: "go()" }] })]);
    expect(scripts.map((s) => s.id)).toEqual(["other", plan[0].id]);
  });

  it("does nothing when the registration is current, replaces it when changed, removes it when planned out", async () => {
    const { api, mock } = fakeApi([{ id: plan[0].id, matches: plan[0].matches, js: [{ code: "go()" }] }]);
    await syncUserScripts(api, plan);
    expect(mock.register).not.toHaveBeenCalled();
    expect(mock.unregister).not.toHaveBeenCalled();
    await syncUserScripts(api, [{ ...plan[0], code: "new()" }]);
    expect(mock.unregister).toHaveBeenCalledWith({ ids: [plan[0].id] });
    expect(mock.register).toHaveBeenCalledTimes(1);
    await syncUserScripts(api, []);
    expect(mock.unregister).toHaveBeenCalledTimes(2);
    expect(mock.register).toHaveBeenCalledTimes(1);
  });

  it("reports an unavailable API without throwing", async () => {
    expect(await syncUserScripts(undefined, plan)).toBe(false);
    const { api, mock } = fakeApi();
    mock.getScripts.mockRejectedValueOnce(new Error("Developer mode off"));
    expect(await syncUserScripts(api, plan)).toBe(false);
    const failing = fakeApi();
    failing.mock.register.mockRejectedValueOnce(new Error("no"));
    expect(await syncUserScripts(failing.api, plan)).toBe(false);
  });
});

describe("userScriptsState", () => {
  const permissions = (granted: boolean) => ({ contains: async () => granted });
  it("walks from permission to Chrome's switch", async () => {
    expect(await userScriptsState({ permissions: permissions(false) })).toBe("needs-permission");
    expect(await userScriptsState({ permissions: permissions(true) })).toBe("needs-toggle");
    expect(await userScriptsState({ permissions: permissions(true), userScripts: { getScripts: async () => { throw new Error("off"); } } as unknown as UserScriptsApi })).toBe("needs-toggle");
    expect(await userScriptsState({ permissions: permissions(true), userScripts: fakeApi().api })).toBe("ready");
    expect(await userScriptsState({})).toBe("needs-permission");
  });
});
