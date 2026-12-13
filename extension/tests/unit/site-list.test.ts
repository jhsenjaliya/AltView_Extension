import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SitePreferencesController } from "../../src/settings/site-preferences";
import { isByProductOnly, listedSiteDomains, pruneDomainSettings } from "../../src/settings/site-list";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

const lists = { allowedDomains: [], blockedDomains: [], siteViewsExcludedDomains: [] };

describe("site list helpers", () => {
  it("does not list a domain that only holds a by-product switch", () => {
    const draft = { "docs.example.com": { alternateViewEnabled: true }, "kept.example.com": { contentBoxesEnabled: true }, "added.example.com": {} };
    const listed = listedSiteDomains({ catalog: ["google.com"], layoutDomains: [], added: [], draft, prefs: lists });
    expect([...listed].sort()).toEqual(["added.example.com", "google.com", "kept.example.com"]);
    expect(isByProductOnly({ alternateViewEnabled: false })).toBe(true);
    expect(isByProductOnly({ alternateViewEnabled: false, contentBoxesEnabled: true })).toBe(false);
  });

  it("lists layout, allowed, blocked and excluded domains", () => {
    const listed = listedSiteDomains({
      catalog: [], layoutDomains: ["a.com"], added: ["b.com"], draft: {},
      prefs: { allowedDomains: ["c.com"], blockedDomains: ["d.com"], siteViewsExcludedDomains: ["www.e.com"] },
    });
    expect([...listed].sort()).toEqual(["a.com", "b.com", "c.com", "d.com", "e.com"]);
  });

  it("prunes only the by-product flag", () => {
    expect(pruneDomainSettings({ "a.com": { alternateViewEnabled: true } }, "a.com", false)).toEqual({});
    expect(pruneDomainSettings({ "a.com": { alternateViewEnabled: true } }, "a.com", true)).toEqual({ "a.com": {} });
    expect(pruneDomainSettings({ "a.com": { alternateViewEnabled: false, contentBoxesEnabled: true } }, "a.com", false))
      .toEqual({ "a.com": { contentBoxesEnabled: true } });
    const same = { "a.com": { contentBoxesEnabled: true } };
    expect(pruneDomainSettings(same, "a.com", false)).toBe(same);
  });
});

describe("config.html structure", () => {
  it("nests sections correctly and ends with the feature request", () => {
    const doc = new DOMParser().parseFromString(readFileSync(resolve(process.cwd(), "config.html"), "utf8"), "text/html");
    const form = doc.querySelector("section.form")!;
    const children = [...form.children].map((child) => child.id || child.className);
    expect(children[0]).toBe("section layout-editor");
    expect(children[1]).toBe("section site-preferences");
    expect(children.at(-1)).toBe("featureRequest");
    const top = (id: string) => doc.getElementById(id)!.closest("section.form > *")!;
    expect(top("createAltView").classList.contains("layout-editor")).toBe(true);
    for (const id of ["siteContentBoxesRow", "sitePageRules", "savedLayoutList", "siteAlternateViewEnabled"]) {
      expect(top(id).classList.contains("site-preferences")).toBe(true);
    }
    expect(doc.querySelector(".site-preferences .layout-editor")).toBeNull();
  });
});

describe("site switch for custom layouts", () => {
  beforeEach(() => {
    const save = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("chrome", { storage: { sync: { set: save, get: vi.fn().mockResolvedValue({}) }, onChanged: { addListener() {} } } });
    const html = readFileSync(resolve(process.cwd(), "config.html"), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
  });
  const toggle = () => document.getElementById("siteAlternateViewEnabled") as HTMLInputElement;
  const options = () => [...(document.getElementById("siteDomain") as HTMLSelectElement).options].map((o) => o.value);

  it("enables the switch for a site that only has saved layouts", () => {
    const controller = new SitePreferencesController(() => {});
    controller.load(DEFAULT_PREFERENCES, "docs.example.com");
    expect(toggle().disabled).toBe(true);
    controller.setLayoutDomains(new Set(["docs.example.com"]));
    expect(toggle().disabled).toBe(false);
    expect(toggle().checked).toBe(true);
    expect(document.getElementById("builtInLayoutName")!.textContent).toBe("AltView for this site");
    expect(document.getElementById("siteViewDescription")!.textContent).toBe("Apply your saved layouts on this site.");
    toggle().checked = false;
    toggle().dispatchEvent(new Event("change"));
    expect(controller.getDomainSettings()["docs.example.com"].alternateViewEnabled).toBe(false);
    expect(toggle().checked).toBe(false);
  });

  it("drops a site from the list after its last layout is deleted", () => {
    const controller = new SitePreferencesController(() => {});
    controller.load(DEFAULT_PREFERENCES, "google.com");
    controller.setLayoutDomains(new Set(["docs.example.com"]));
    const selector = document.getElementById("siteDomain") as HTMLSelectElement;
    selector.value = "docs.example.com";
    selector.dispatchEvent(new Event("change"));
    toggle().checked = false;
    toggle().dispatchEvent(new Event("change"));
    expect(options()).toContain("docs.example.com");
    controller.setLayoutDomains(new Set());
    expect(options()).not.toContain("docs.example.com");
    expect(controller.selectedDomain).toBe("google.com");
    expect(controller.getDomainSettings()["docs.example.com"]).toBeUndefined();
  });

  it("keeps content-box settings when the last layout is deleted", () => {
    const controller = new SitePreferencesController(() => {});
    controller.load({ ...DEFAULT_PREFERENCES, domainSettings: { "docs.example.com": { alternateViewEnabled: false, contentBoxesEnabled: true } } }, "google.com");
    controller.setLayoutDomains(new Set(["docs.example.com"]));
    controller.setLayoutDomains(new Set());
    expect(options()).toContain("docs.example.com");
    expect(controller.getDomainSettings()["docs.example.com"]).toEqual({ contentBoxesEnabled: true });
  });
});
