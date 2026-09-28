export interface StyleBackup {
  element: HTMLElement;
  originalStyle: string | null;
}

export interface NodePlacementBackup {
  target: HTMLElement;
  originalParent: HTMLElement;
  originalNextSibling: Node | null;
}

export interface HiddenElementBackup {
  element: HTMLElement;
  originalDisplay: string;
}

export class TransactionLedger {
  private nodeBackups: NodePlacementBackup[] = [];
  private styleBackups: StyleBackup[] = [];
  private hiddenElements: HiddenElementBackup[] = [];
  private createdElements: HTMLElement[] = [];
  private active = false;

  recordNodeRelocation(target: HTMLElement): void {
    if (!target.parentElement) {
      return;
    }

    this.nodeBackups.push({
      target,
      originalParent: target.parentElement,
      originalNextSibling: target.nextSibling,
    });
    this.active = true;
  }

  recordStyle(element: HTMLElement): void {
    if (this.styleBackups.some((b) => b.element === element)) {
      return;
    }

    this.styleBackups.push({
      element,
      originalStyle: element.getAttribute("style"),
    });
    this.active = true;
  }

  recordHiddenElement(element: HTMLElement): void {
    if (this.hiddenElements.some((b) => b.element === element)) {
      return;
    }

    this.hiddenElements.push({
      element,
      originalDisplay: element.style.display,
    });
    element.style.display = "none";
    this.active = true;
  }

  recordCreatedElement(element: HTMLElement): void {
    this.createdElements.push(element);
    this.active = true;
  }

  restore(): void {
    if (
      !this.active &&
      this.createdElements.length === 0 &&
      this.hiddenElements.length === 0 &&
      this.styleBackups.length === 0 &&
      this.nodeBackups.length === 0
    ) {
      return;
    }

    // 1. Restore relocated nodes to exact original parent and sibling in LIFO order
    while (this.nodeBackups.length > 0) {
      const backup = this.nodeBackups.pop()!;
      const { target, originalParent, originalNextSibling } = backup;
      if (originalNextSibling && originalParent.contains(originalNextSibling)) {
        originalParent.insertBefore(target, originalNextSibling);
      } else {
        originalParent.appendChild(target);
      }
    }

    // 2. Restore inline styles in LIFO order
    while (this.styleBackups.length > 0) {
      const backup = this.styleBackups.pop()!;
      if (backup.originalStyle !== null) {
        backup.element.setAttribute("style", backup.originalStyle);
      } else {
        backup.element.removeAttribute("style");
      }
    }

    // 3. Restore hidden right-side elements
    while (this.hiddenElements.length > 0) {
      const backup = this.hiddenElements.pop()!;
      backup.element.style.display = backup.originalDisplay;
    }

    // 4. Remove any adapter-created elements
    while (this.createdElements.length > 0) {
      const element = this.createdElements.pop()!;
      element.remove();
    }

    this.active = false;
  }

  isActive(): boolean {
    return this.active;
  }

  clear(): void {
    this.nodeBackups = [];
    this.styleBackups = [];
    this.hiddenElements = [];
    this.createdElements = [];
    this.active = false;
  }
}
