import { describe, it, expect } from "vitest";
import { getMockAds } from "../../src/shared/mock-ads";

describe("getMockAds", () => {
  it("returns 3 mock ad creatives", () => {
    const ads = getMockAds({ width: 320, height: 280 });
    expect(ads).toHaveLength(3);
  });

  it("each ad has required fields", () => {
    const ads = getMockAds({ width: 320, height: 280 });
    for (const ad of ads) {
      expect(ad.id).toBeTruthy();
      expect(ad.headline.length).toBeGreaterThan(0);
      expect(ad.headline.length).toBeLessThanOrEqual(90);
      expect(ad.body.length).toBeGreaterThan(0);
      expect(ad.clickUrl).toMatch(/^https:\/\//);
      expect(ad.advertiser).toBeTruthy();
      expect(ad.adSize.width).toBe(320);
      expect(ad.adSize.height).toBe(280);
    }
  });

  it("adapts adSize to requested dimensions", () => {
    const ads = getMockAds({ width: 160, height: 600 });
    expect(ads[0].adSize).toEqual({ width: 160, height: 600 });
  });
});
