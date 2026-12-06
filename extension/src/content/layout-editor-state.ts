type LayoutWindow = Window & {
  altViewEditorActive?: boolean;
  altViewEditorChanged?: () => void;
};

export function isLayoutEditorActive(): boolean {
  return (window as LayoutWindow).altViewEditorActive === true;
}

export function setLayoutEditorActive(active: boolean): void {
  const layoutWindow = window as LayoutWindow;
  layoutWindow.altViewEditorActive = active;
  layoutWindow.altViewEditorChanged?.();
}

export function watchLayoutEditor(callback: (() => void) | undefined): void {
  (window as LayoutWindow).altViewEditorChanged = callback;
}
