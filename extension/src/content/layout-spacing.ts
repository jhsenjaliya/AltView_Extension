import type { Rect } from "../shared/types";
import { TransactionLedger } from "./adapters/transaction-ledger";

type Axis = "width" | "height";
const TOLERANCE = 2;

function isNeutralPaint(color: string): boolean {
  const channels = color.match(/[\d.]+/g)?.map(Number) ?? [];
  if (channels.length === 4 && channels[3] === 0) return true;
  const rgb = channels.slice(0, 3);
  if (rgb.length !== 3) return color === "transparent";
  const min = Math.min(...rgb);
  const max = Math.max(...rgb);
  return max - min <= 12 && (min >= 225 || max <= 45);
}

export function isLayoutSpacer(element: Element, style: CSSStyleDeclaration): boolean {
  if (element.localName !== "div" || element.childElementCount || element.textContent?.trim() ||
      element.shadowRoot || element.matches("[role], [tabindex], [aria-label], [contenteditable]") ||
      ["absolute", "fixed", "sticky"].includes(style.position) || style.backgroundImage !== "none" ||
      style.boxShadow !== "none" || !isNeutralPaint(style.backgroundColor) ||
      [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth]
        .some((width) => Number.parseFloat(width) > 0)) return false;
  return ["::before", "::after"].every((pseudo) => {
    const content = getComputedStyle(element, pseudo).content;
    return content === "none" || content === "normal";
  });
}

function setSize(ledger: TransactionLedger, element: HTMLElement, axis: Axis, size: number): void {
  ledger.setStyle(element, "box-sizing", "border-box", "important");
  ledger.setStyle(element, axis, `${size}px`, "important");
  ledger.setStyle(element, "min-" + axis, "0px", "important");
  ledger.setStyle(element, "max-" + axis, "none", "important");
}

function transferGridTrack(
  ledger: TransactionLedger, container: HTMLElement, style: CSSStyleDeclaration,
  axis: Axis, owner: DOMRect, donor: DOMRect | null, amount: number,
): boolean {
  const horizontal = axis === "width";
  const key = horizontal ? "grid-template-columns" : "grid-template-rows";
  const raw = style.getPropertyValue(key).trim().split(/\s+/);
  if (raw.length < 2 || raw.length > 20 || !raw.every((track) => /^\d+(?:\.\d+)?px$/.test(track))) return false;
  const tracks = raw.map((track) => Number.parseFloat(track));
  const box = container.getBoundingClientRect();
  const gap = Number.parseFloat(horizontal ? style.columnGap : style.rowGap) || 0;
  let position = horizontal
    ? box.left + container.clientLeft + (Number.parseFloat(style.paddingLeft) || 0)
    : box.top + container.clientTop + (Number.parseFloat(style.paddingTop) || 0);
  const ownerStart = horizontal ? owner.left : owner.top;
  for (let i = 0; i < tracks.length; i++) {
    const next = position + tracks[i] + gap;
    const last = i === tracks.length - 1;
    const hasSpace = donor
      ? !last && Math.abs((horizontal ? donor.left : donor.top) - next) <= TOLERANCE &&
        Math.abs(donor[axis] - tracks[i + 1]) <= TOLERANCE && tracks[i + 1] >= amount
      : last;
    if (hasSpace && Math.abs(ownerStart - position) <= TOLERANCE &&
        Math.abs(owner[axis] - tracks[i]) <= TOLERANCE) {
      tracks[i] += amount;
      if (donor) tracks[i + 1] -= amount;
      ledger.setStyle(container, key, tracks.map((track) => `${track}px`).join(" "), "important");
      return true;
    }
    position = next;
  }
  return false;
}

function transferAlongAxis(
  ledger: TransactionLedger, target: HTMLElement, axis: Axis, requestedEdge: number,
  useOuterGutter = false,
): void {
  const horizontal = axis === "width";
  for (let owner: HTMLElement | null = target; owner && owner !== document.body; owner = owner.parentElement) {
    const parent = owner.parentElement;
    if (!parent || parent === document.body) continue;
    const ownerBox = owner.getBoundingClientRect();
    const edge = horizontal ? ownerBox.right : ownerBox.bottom;
    const amount = Math.ceil(requestedEdge - edge);
    if (amount <= 0) continue;

    const style = getComputedStyle(parent);
    const grid = style.display === "grid" || style.display === "inline-grid";
    const donor = owner.nextElementSibling;
    if (!(donor instanceof HTMLElement) || !isLayoutSpacer(donor, getComputedStyle(donor))) {
      // A clipped right rail can use the page margin beyond a visible grid.
      // Keep the grid's own width fixed so the other tracks stay in place.
      if (useOuterGutter && grid && owner !== target && style.overflowX === "visible" &&
          getComputedStyle(owner).overflowX !== "visible") {
        const increase = Math.ceil(requestedEdge - ownerBox.left - owner.clientLeft - owner.clientWidth);
        if (ownerBox.right + increase <= target.ownerDocument.documentElement.clientWidth &&
            transferGridTrack(ledger, parent, style, axis, ownerBox, null, increase)) {
          setSize(ledger, owner, axis, ownerBox[axis] + increase);
          return;
        }
      }
      continue;
    }

    const donorBox = donor.getBoundingClientRect();
    const donorStart = horizontal ? donorBox.left : donorBox.top;
    const crossOverlap = horizontal
      ? Math.min(ownerBox.bottom, donorBox.bottom) - Math.max(ownerBox.top, donorBox.top)
      : Math.min(ownerBox.right, donorBox.right) - Math.max(ownerBox.left, donorBox.left);
    const gap = Number.parseFloat(horizontal ? style.columnGap : style.rowGap) || 0;
    if (amount > donorBox[axis] || crossOverlap <= TOLERANCE ||
        Math.abs(donorStart - edge - gap) > TOLERANCE) continue;

    if (grid) {
      if (!transferGridTrack(ledger, parent, style, axis, ownerBox, donorBox, amount)) continue;
      setSize(ledger, owner, axis, ownerBox[axis] + amount);
      setSize(ledger, donor, axis, donorBox[axis] - amount);
      return;
    }
    const flex = style.display === "flex" || style.display === "inline-flex";
    const fitsFlex = flex && style.flexWrap === "nowrap" && style.flexDirection === (horizontal ? "row" : "column");
    if (!fitsFlex && (horizontal || !["block", "flow-root"].includes(style.display))) continue;
    const ownerSize = ownerBox[axis] + amount;
    const donorSize = donorBox[axis] - amount;
    setSize(ledger, owner, axis, ownerSize);
    setSize(ledger, donor, axis, donorSize);
    if (fitsFlex) {
      ledger.setStyle(owner, "flex", `0 0 ${ownerSize}px`, "important");
      ledger.setStyle(donor, "flex", `0 0 ${donorSize}px`, "important");
    }
    return;
  }
}

export function reclaimAdjacentSpace(
  ledger: TransactionLedger, target: HTMLElement, wanted: Rect,
  options: { width: boolean; height: boolean; outerGutter: boolean },
): void {
  if (options.width) transferAlongAxis(ledger, target, "width", wanted.x + wanted.width, options.outerGutter);
  if (options.height) transferAlongAxis(ledger, target, "height", wanted.y + wanted.height);
}
