import type { SiteAdapter, UserPreferences } from "../../shared/types";
import { matchesDomain } from "../../shared/domain-rules";
import { GoogleSearchAdapter } from "./google-search-adapter";

export class SiteAdapterRegistry {
  private readonly adapters: SiteAdapter[] = [new GoogleSearchAdapter()];
  private activeAdapter: SiteAdapter | null = null;

  findMatchingAdapter(url: URL): SiteAdapter | null {
    return this.adapters.find((adapter) => adapter.matches(url)) ?? null;
  }

  isAdapterEnabled(adapter: SiteAdapter, prefs: UserPreferences, hostname: string): boolean {
    if (prefs.enabled === false || !prefs.siteRestructuringEnabled) {
      return false;
    }
    if (prefs.siteViewsExcludedDomains.some((domain) => matchesDomain(hostname, domain))) {
      return false;
    }

    const disabledList = prefs.disabledSiteAdapters ?? [];
    const fullKey = `${adapter.id}:${hostname}`;
    return !disabledList.includes(adapter.id) && !disabledList.includes(fullKey);
  }

  getActiveAdapter(): SiteAdapter | null {
    return this.activeAdapter;
  }

  setActiveAdapter(adapter: SiteAdapter | null): void {
    this.activeAdapter = adapter;
  }

  restoreActive(): void {
    if (this.activeAdapter) {
      this.activeAdapter.restore();
      this.activeAdapter = null;
    }
  }
}
