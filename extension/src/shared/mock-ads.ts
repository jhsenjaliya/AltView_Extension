import type { AdCreative } from "./ad-types";

const MOCK_AD_DATA: Array<Omit<AdCreative, "adSize">> = [
  {
    id: "mock-ad-001",
    headline: "Build Better Apps Faster",
    body: "Ship production-ready features with our developer platform. Free tier available.",
    imageUrl: "https://placehold.co/320x160/e2e8f0/475569?text=DevTools+Ad",
    clickUrl: "https://example.com/mock-devtools",
    advertiser: "DevTools Inc",
  },
  {
    id: "mock-ad-002",
    headline: "Cloud Hosting Made Simple",
    body: "Deploy in seconds. Scale without limits. Start your free trial today.",
    imageUrl: "https://placehold.co/320x160/dbeafe/1e40af?text=Cloud+Ad",
    clickUrl: "https://example.com/mock-cloud",
    advertiser: "CloudScale",
  },
  {
    id: "mock-ad-003",
    headline: "Learn to Code in 2026",
    body: "Join millions of learners. Interactive courses for every skill level.",
    imageUrl: "https://placehold.co/320x160/dcfce7/166534?text=Learn+Ad",
    clickUrl: "https://example.com/mock-learn",
    advertiser: "CodeCamp",
  },
];

export function getMockAds(size: { width: number; height: number }): AdCreative[] {
  return MOCK_AD_DATA.map((ad) => ({
    ...ad,
    adSize: { width: size.width, height: size.height },
  }));
}
