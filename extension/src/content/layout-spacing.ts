import { TransactionLedger } from "./adapters/transaction-ledger";

type Axis = "width" | "height";
export type LayoutEdge = "left" | "right" | "top" | "bottom";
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
  axis: Axis, owner: DOMRect, donor: DOMRect | null, amount: number, direction: -1 | 1,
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
    const donorIndex = i + direction;
    const donorTrack = tracks[donorIndex];
    const donorPosition = direction === 1 ? next : position - gap - donorTrack;
    const hasSpace = donor
      ? donorTrack >= amount && Math.abs((horizontal ? donor.left : donor.top) - donorPosition) <= TOLERANCE &&
        Math.abs(donor[axis] - donorTrack) <= TOLERANCE
      : donorIndex === tracks.length;
    if (hasSpace && Math.abs(ownerStart - position) <= TOLERANCE &&
        Math.abs(owner[axis] - tracks[i]) <= TOLERANCE) {
      tracks[i] += amount;
      if (donor) tracks[donorIndex] -= amount;
      ledger.setStyle(container, key, tracks.map((track) => `${track}px`).join(" "), "important");
      return true;
    }
    position = next;
  }
  return false;
}

export function reclaimAdjacentSpace(
  ledger: TransactionLedger, target: HTMLElement, edge: LayoutEdge, requestedEdge: number, useOuterGutter: boolean,
): void {
  const horizontal = edge === "left" || edge === "right";
  const axis = horizontal ? "width" : "height";
  const leading = edge === "left" || edge === "top";
  const direction = leading ? -1 : 1;
  const opposite = horizontal ? (leading ? "right" : "left") : (leading ? "bottom" : "top");
  for (let owner: HTMLElement | null = target; owner && owner !== document.body; owner = owner.parentElement) {
    const parent = owner.parentElement;
    if (!parent || parent === document.body) continue;
    const ownerBox = owner.getBoundingClientRect();
    const ownerStyle = getComputedStyle(owner);
    const overflow = horizontal ? ownerStyle.overflowX : ownerStyle.overflowY;
    const clips = owner !== target && overflow !== "visible";
    const inset = horizontal ? owner.clientLeft : owner.clientTop;
    const innerSize = horizontal ? owner.clientWidth : owner.clientHeight;
    const innerStart = horizontal ? ownerBox.left + inset : ownerBox.top + inset;
    const boundary = clips ? (leading ? innerStart : innerStart + innerSize) : ownerBox[edge];
    const amount = Math.ceil((requestedEdge - boundary) * direction);
    if (amount <= TOLERANCE) continue;

    const style = getComputedStyle(parent);
    const grid = style.display === "grid" || style.display === "inline-grid";
    const donor = leading ? owner.previousElementSibling : owner.nextElementSibling;
    if (!(donor instanceof HTMLElement) || !isLayoutSpacer(donor, getComputedStyle(donor))) {
      // Extend a clipped final track into visible space without moving the grid.
      const doc = target.ownerDocument.documentElement;
      const limit = horizontal ? doc.clientWidth : Math.max(innerHeight, doc.scrollHeight - scrollY);
      if (!leading && useOuterGutter && grid && clips &&
          (horizontal ? style.overflowX : style.overflowY) === "visible" &&
          ownerBox[edge] + amount <= limit &&
          transferGridTrack(ledger, parent, style, axis, ownerBox, null, amount, direction)) {
        setSize(ledger, owner, axis, ownerBox[axis] + amount);
        return;
      }
      continue;
    }

    const donorBox = donor.getBoundingClientRect();
    const crossOverlap = horizontal
      ? Math.min(ownerBox.bottom, donorBox.bottom) - Math.max(ownerBox.top, donorBox.top)
      : Math.min(ownerBox.right, donorBox.right) - Math.max(ownerBox.left, donorBox.left);
    const gap = Number.parseFloat(horizontal ? style.columnGap : style.rowGap) || 0;
    if (amount > donorBox[axis] || crossOverlap <= TOLERANCE ||
        Math.abs((donorBox[opposite] - ownerBox[edge]) * direction - gap) > TOLERANCE) continue;

    if (grid) {
      if (!transferGridTrack(ledger, parent, style, axis, ownerBox, donorBox, amount, direction)) continue;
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
