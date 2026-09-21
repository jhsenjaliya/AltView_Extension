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
  private nodeBackup: NodePlacementBackup | null = null;
  private styleBackups: StyleBackup[] = [];
  private hiddenElements: HiddenElementBackup[] = [];
  private createdElements: HTMLElement[] = [];
  private active = false;

  recordNodeRelocation(target: HTMLElement): void {
    if (!target.parentElement) {
      return;
    }

    this.nodeBackup = {
      target,
      originalParent: target.parentElement,
      originalNextSibling: target.nextSibling,
    };
    this.active = true;
  }

  recordStyle(element: HTMLElement): void {
    this.styleBackups.push({
      element,
      originalStyle: element.getAttribute("style"),
    });
    this.active = true;
  }

  recordHiddenElement(element: HTMLElement): void {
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
      this.styleBackups.length === 0
    ) {
      return;
    }

    // 1. Restore relocated node to exact original parent and sibling
    if (this.nodeBackup) {
      const { target, originalParent, originalNextSibling } = this.nodeBackup;
      if (originalNextSibling && originalParent.contains(originalNextSibling)) {
        originalParent.insertBefore(target, originalNextSibling);
      } else {
        originalParent.appendChild(target);
      }
      this.nodeBackup = null;
    }

    // 2. Restore inline styles
    for (const backup of this.styleBackups) {
      if (backup.originalStyle !== null) {
        backup.element.setAttribute("style", backup.originalStyle);
      } else {
        backup.element.removeAttribute("style");
      }
    }
    this.styleBackups = [];

    // 3. Restore hidden right-side elements
    for (const backup of this.hiddenElements) {
      backup.element.style.display = backup.originalDisplay;
    }
    this.hiddenElements = [];

    // 4. Remove any adapter-created elements
    for (const element of this.createdElements) {
      element.remove();
    }
    this.createdElements = [];

    this.active = false;
  }

  isActive(): boolean {
    return this.active;
  }

  clear(): void {
    this.nodeBackup = null;
    this.styleBackups = [];
    this.hiddenElements = [];
    this.createdElements = [];
    this.active = false;
  }
}
