/**
 * The layout section shows one status line. Its text comes from, in order: a transient message
 * (set while the panel reacts to the page), "editing" while the page editor is open, then the
 * state of the page that the layout library describes.
 */
export function renderCreateStatus(): void {
  const start = document.getElementById("createAltView");
  const status = document.getElementById("createAltViewStatus");
  if (!start || !status) return;
  status.textContent = start.dataset.transient ||
    (start.dataset.editing === "true" ? "Editing on the page. Use the toolbar at the bottom of the page." : "") ||
    start.dataset.status || "";
}
