import type { SiteAdapter, UserPreferences } from "../../shared/types";
import { isAlternateSiteViewEnabled } from "../../shared/domain-settings";
import { VedapathBookAdapter } from "../../sites/vedapath/book-adapter";
import { VedapathVerseAdapter } from "../../sites/vedapath/verse-adapter";
import { GoogleSearchAdapter } from "./google-search-adapter";

export class SiteAdapterRegistry {
  private readonly adapters: SiteAdapter[] = [new GoogleSearchAdapter(), new VedapathBookAdapter(), new VedapathVerseAdapter()];
  private activeAdapter: SiteAdapter | null = null;

  findMatchingAdapter(url: URL): SiteAdapter | null {
    return this.adapters.find((adapter) => adapter.matches(url)) ?? null;
  }

  isAdapterEnabled(adapter: SiteAdapter, prefs: UserPreferences, hostname: string): boolean {
    return prefs.enabled && isAlternateSiteViewEnabled(hostname, prefs, [adapter.id]);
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
