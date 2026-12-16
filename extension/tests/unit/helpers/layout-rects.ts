import { vi } from "vitest";

/**
 * jsdom has no layout, so every element would report no rects. This reports a rect for every element
 * except those a real browser would not lay out: an element, or a descendant of one, with `display: none`.
 * Unlike a constant rect, it makes an element an edit has hidden stop resolving, as it does on a real page.
 */
export function mockLayoutRects(): void {
  const hidden = (node: Element | null): boolean => {
    for (let current = node; current; current = current.parentElement) {
      if (current instanceof HTMLElement && getComputedStyle(current).display === "none") return true;
    }
    return false;
  };
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (this: HTMLElement) {
    return (hidden(this) ? [] : [{}]) as unknown as DOMRectList;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const size = hidden(this) ? 0 : 10;
    return { x: 0, y: 0, left: 0, top: 0, right: size, bottom: size, width: size, height: size, toJSON: () => ({}) } as DOMRect;
  });
}
