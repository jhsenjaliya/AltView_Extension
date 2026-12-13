/**
 * Records every write a site adapter makes to a native page so the page can be returned to
 * its native state without erasing changes the site made in the meantime.
 *
 * Ownership is tracked per style property, per attribute, and per relocated node. A value is
 * restored only while it still holds what the adapter last wrote; anything the site has since
 * changed is left alone and reported as an ownership conflict.
 */

export type RestoreStatus = "complete" | "ownership-conflict" | "operation-failure";

export interface RestoreOutcome {
  status: RestoreStatus;
  /** Values or placements the site changed while they were managed. */
  conflicts: number;
  /** Inverse operations that threw. */
  failures: number;
  /** Adapter-created containers kept because native content inside them could not be moved home. */
  retained: HTMLElement[];
}

interface Declaration {
  value: string;
  priority: string;
}

interface OwnedProperty {
  /** `null` when the property was absent before the adapter's first write. */
  original: Declaration | null;
  /** `null` when the adapter's latest write removed the property. */
  written: Declaration | null;
}

interface StyleRecord {
  element: HTMLElement;
  originalAttribute: string | null;
  originalDeclarations: Map<string, Declaration>;
  properties: Map<string, OwnedProperty>;
}

interface AttributeRecord {
  element: Element;
  name: string;
  original: string | null;
  written: string | null;
}

interface RelocationRecord {
  node: Node;
  originalParent: Node;
  originalNext: Node | null;
  originalPrevious: Node | null;
  managedParent: Node;
  /** False when the node must move by plain insertion, never by the browser's state-preserving move. */
  preserveState: boolean;
}

function declarations(style: CSSStyleDeclaration): Map<string, Declaration> {
  const result = new Map<string, Declaration>();
  for (let index = 0; index < style.length; index += 1) {
    const name = style[index]!;
    result.set(name, { value: style.getPropertyValue(name), priority: style.getPropertyPriority(name) });
  }
  return result;
}

function sameDeclaration(a: Declaration | null | undefined, b: Declaration | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.value === b.value && a.priority === b.priority;
}

function sameDeclarations(a: Map<string, Declaration>, b: Map<string, Declaration>): boolean {
  if (a.size !== b.size) return false;
  for (const [name, declaration] of a) {
    if (!sameDeclaration(declaration, b.get(name))) return false;
  }
  return true;
}

interface InteractionState {
  active: HTMLElement;
  selection: [number | null, number | null, "forward" | "backward" | "none" | null] | null;
  range: [Node, number, Node, number] | null;
}

function captureInteraction(node: Node): InteractionState | null {
  const doc = node.ownerDocument;
  const active = doc?.activeElement as HTMLElement | null;
  if (!doc || !active || active === doc.body || !node.contains(active)) return null;
  let selection: InteractionState["selection"] = null;
  try {
    const field = active as HTMLInputElement;
    if (typeof field.selectionStart === "number") {
      selection = [field.selectionStart, field.selectionEnd, field.selectionDirection];
    }
  } catch {
    // Some input types do not expose a text selection.
  }
  const picked = doc.getSelection?.();
  const range: InteractionState["range"] =
    picked && picked.anchorNode && picked.focusNode && node.contains(picked.anchorNode) && node.contains(picked.focusNode)
      ? [picked.anchorNode, picked.anchorOffset, picked.focusNode, picked.focusOffset]
      : null;
  return { active, selection, range };
}

function restoreInteraction(state: InteractionState | null): void {
  if (!state || !state.active.isConnected) return;
  const doc = state.active.ownerDocument;
  if (doc.activeElement !== state.active) {
    state.active.focus({ preventScroll: true });
  }
  try {
    if (state.selection) {
      (state.active as HTMLInputElement).setSelectionRange(state.selection[0], state.selection[1], state.selection[2] ?? undefined);
    } else if (state.range) {
      doc.getSelection?.()?.setBaseAndExtent(...state.range);
    }
  } catch {
    // The selection cannot be reapplied to this control; focus is still preserved.
  }
}

/**
 * Moves a connected node, keeping focus and selection inside it. Uses the browser's
 * state-preserving move where it exists, which also keeps frames, media and animations running.
 */
export function moveNode(node: Node, parent: Node, before: Node | null, preserveState = true): void {
  const preserving = (parent as unknown as { moveBefore?: (node: Node, before: Node | null) => void }).moveBefore;
  // Chromium 153 leaves a <details> moved this way from a content script rendering closed after it
  // opens (its body keeps zero height), so a subtree holding one is moved by plain insertion.
  const holdsDetails = node instanceof Element && (node.matches("details") || node.querySelector("details") !== null);
  if (preserveState && typeof preserving === "function" && node.isConnected && parent.isConnected && !holdsDetails) {
    try {
      preserving.call(parent, node, before);
      return;
    } catch {
      // Not movable in place (for example across documents); fall back to a plain insertion.
    }
  }
  const interaction = captureInteraction(node);
  parent.insertBefore(node, before);
  restoreInteraction(interaction);
}

export class TransactionLedger {
  private styles = new Map<HTMLElement, StyleRecord>();
  private attributes: AttributeRecord[] = [];
  private relocations: RelocationRecord[] = [];
  private createdElements: HTMLElement[] = [];
  private protectedNodes: Node[] = [];
  private cleanups: (() => void)[] = [];

  /**
   * Runs `undo` when this ledger is restored, before any other inverse operation. For writes the
   * ledger cannot record itself, such as replaced text, and for observers that keep an edit applied.
   */
  onRestore(undo: () => void): void {
    this.cleanups.push(undo);
  }

  /** Applies style writes to an element and takes ownership of every property they changed. */
  writeStyle(element: HTMLElement, write: (style: CSSStyleDeclaration) => void): void {
    const originalAttribute = element.getAttribute("style");
    const before = declarations(element.style);
    write(element.style);
    const after = declarations(element.style);
    let record = this.styles.get(element);
    for (const name of new Set([...before.keys(), ...after.keys()])) {
      const previous = before.get(name) ?? null;
      const next = after.get(name) ?? null;
      if (sameDeclaration(previous, next)) continue;
      if (!record) {
        record = { element, originalAttribute, originalDeclarations: before, properties: new Map() };
        this.styles.set(element, record);
      }
      const owned = record.properties.get(name);
      // Ownership follows the latest write; the original is recorded once.
      if (owned) owned.written = next;
      else record.properties.set(name, { original: previous, written: next });
    }
  }

  setStyle(element: HTMLElement, property: string, value: string, priority = ""): void {
    this.writeStyle(element, (style) => style.setProperty(property, value, priority));
  }

  removeStyle(element: HTMLElement, property: string): void {
    this.writeStyle(element, (style) => style.removeProperty(property));
  }

  /** Hides a native element with an owned `display: none`. */
  hide(element: HTMLElement): void {
    this.setStyle(element, "display", "none");
  }

  setAttribute(element: Element, name: string, value: string | null): void {
    const current = element.getAttribute(name);
    if (current === value) return;
    const record = this.attributes.find((entry) => entry.element === element && entry.name === name);
    if (record) record.written = value;
    else this.attributes.push({ element, name, original: current, written: value });
    if (value === null) element.removeAttribute(name);
    else element.setAttribute(name, value);
  }

  /**
   * Marks a native node whose ancestor chain the adapter must never change. Google's AI Mode
   * handoff walks the live ancestors of its AI root to decide what stays visible, so moving the
   * root or anything that contains it hides the page when the user submits "Ask anything".
   * Protection lasts until the next restore.
   */
  protect(node: Node): void {
    if (!this.protectedNodes.includes(node)) this.protectedNodes.push(node);
  }

  /** Whether relocating `node` would change the ancestors of a protected node. */
  wouldMoveProtected(node: Node): boolean {
    return this.protectedNodes.some((guarded) => node === guarded || node.contains(guarded));
  }

  /**
   * Moves a native node and records where it came from and where the adapter put it. A move that
   * would carry a protected node is refused and reported as `false`; the page stays as it was.
   */
  relocate(node: Node, parent: Node, before: Node | null = null, preserveState = true): boolean {
    if (this.wouldMoveProtected(node)) return false;
    const originalParent = node.parentNode;
    if (originalParent === parent && node.nextSibling === before) return true;
    if (originalParent) {
      this.relocations.push({
        node,
        originalParent,
        originalNext: node.nextSibling,
        originalPrevious: node.previousSibling,
        managedParent: parent,
        preserveState,
      });
    }
    moveNode(node, parent, before, preserveState);
    return true;
  }

  recordCreatedElement(element: HTMLElement): void {
    this.createdElements.push(element);
  }

  /** Whether the adapter currently holds this node away from its native position. */
  holds(node: Node): boolean {
    return this.relocations.some((record) => record.node === node);
  }

  isActive(): boolean {
    return this.styles.size > 0 || this.attributes.length > 0 ||
      this.relocations.length > 0 || this.createdElements.length > 0 || this.cleanups.length > 0;
  }

  /**
   * Runs every inverse operation whose ownership is established. Idempotent: a second call
   * finds nothing recorded and reports `complete`.
   */
  restore(): RestoreOutcome {
    this.protectedNodes = [];
    let conflicts = 0;
    let failures = 0;
    const stranded: Node[] = [];
    const attempt = (operation: () => boolean): void => {
      try {
        if (!operation()) conflicts += 1;
      } catch {
        failures += 1;
      }
    };

    // 0. Observers and other writes the ledger cannot record, latest first.
    while (this.cleanups.length > 0) attempt(() => { this.cleanups.pop()!(); return true; });

    // 1. Relocated nodes, latest first, so earlier anchors are back in place when needed.
    while (this.relocations.length > 0) {
      const record = this.relocations.pop()!;
      try {
        if (!this.restorePlacement(record)) conflicts += 1;
      } catch {
        failures += 1;
        // The node could not go home; whatever holds it must not be thrown away.
        if (record.node.parentNode === record.managedParent) stranded.push(record.node);
      }
    }

    // 2. Owned style properties.
    for (const record of Array.from(this.styles.values()).reverse()) {
      attempt(() => this.restoreStyle(record));
    }
    this.styles.clear();

    // 3. Owned attributes.
    while (this.attributes.length > 0) {
      const record = this.attributes.pop()!;
      attempt(() => {
        const current = record.element.getAttribute(record.name);
        if (current === record.original) return true;
        if (current !== record.written) return false;
        if (record.original === null) record.element.removeAttribute(record.name);
        else record.element.setAttribute(record.name, record.original);
        return true;
      });
    }

    // 4. Created elements, unless one still holds native content whose move home failed.
    const retained: HTMLElement[] = [];
    while (this.createdElements.length > 0) {
      const element = this.createdElements.pop()!;
      if (stranded.some((node) => element.contains(node))) {
        retained.push(element);
        continue;
      }
      attempt(() => {
        element.remove();
        return true;
      });
    }

    const status: RestoreStatus = failures > 0 ? "operation-failure" : conflicts > 0 ? "ownership-conflict" : "complete";
    return { status, conflicts, failures, retained };
  }

  private restorePlacement(record: RelocationRecord): boolean {
    const { node, originalParent, originalNext, originalPrevious, managedParent, preserveState } = record;
    if (node.parentNode === originalParent && node.nextSibling === originalNext) return true;
    if (node.parentNode !== managedParent) {
      // The site detached the node (nothing to bring back) or moved it somewhere of its own.
      return !node.isConnected;
    }
    // The node goes back to its own parent even when the site has detached that parent: that is
    // the exact inverse, and the node then shares the fate the site chose for its subtree. The
    // detached parent itself is never reattached.
    if (originalNext === null) {
      moveNode(node, originalParent, null, preserveState);
      return true;
    }
    if (originalNext.parentNode === originalParent) {
      moveNode(node, originalParent, originalNext, preserveState);
      return true;
    }
    // The anchor is gone: use the nearest surviving neighbor and report that order may differ.
    const after = originalPrevious?.parentNode === originalParent ? originalPrevious.nextSibling : null;
    moveNode(node, originalParent, after, preserveState);
    return false;
  }

  private restoreStyle(record: StyleRecord): boolean {
    const { element, properties, originalAttribute, originalDeclarations } = record;
    let owned = true;
    for (const [name, { original, written }] of properties) {
      const value = element.style.getPropertyValue(name);
      const current: Declaration | null = value === "" ? null : { value, priority: element.style.getPropertyPriority(name) };
      if (sameDeclaration(current, original)) continue;
      if (!sameDeclaration(current, written)) {
        owned = false;
        continue;
      }
      if (original) element.style.setProperty(name, original.value, original.priority);
      else element.style.removeProperty(name);
    }
    // With nothing left of the adapter's writes, put back the site's own attribute text.
    if (owned && sameDeclarations(declarations(element.style), originalDeclarations)) {
      if (originalAttribute === null) element.removeAttribute("style");
      else if (element.getAttribute("style") !== originalAttribute) element.setAttribute("style", originalAttribute);
    }
    return owned;
  }
}
