import type { LayoutEdit } from "./layout-authoring";

const quote = (name: string) => "‘" + name + "’";
const signed = (value: number) => (value > 0 ? "+" : "") + value;

/**
 * One edit in plain words, for the advanced edit list. `name` is how the edited block is called
 * on this page (a heading or first words); it is never read from the saved layout, which only
 * holds structural anchors.
 */
/**
 * A short summary of a whole layout, for its row in the layout list when it has no description.
 * Built from edit kinds only: no note text, filter words or replaced text.
 */
export function summarizeLayout(edits: LayoutEdit[]): string {
  const counts = new Map<string, number>();
  const extras: string[] = [];
  const count = (label: string) => counts.set(label, (counts.get(label) ?? 0) + 1);
  for (const edit of edits) {
    switch (edit.kind) {
      case "hide": count("hide"); break;
      case "collapse": count("collapse"); break;
      case "move": case "relocate": case "geometry": count("move"); break;
      case "pin": count("pin"); break;
      case "grid": count("grid"); break;
      case "filter": count("filter"); break;
      case "text": count("text"); break;
      case "style": count("style"); break;
      case "enhance":
        if (edit.enhancement.kind === "note") count("note");
        else extras.push(edit.enhancement.kind === "headings" ? "adds a heading index" : "emphasizes headings");
        break;
      case "page":
        if (edit.reader) extras.push("uses reader view");
        if (edit.theme) extras.push("uses the " + (edit.theme === "contrast" ? "high-contrast" : edit.theme) + " theme");
        break;
    }
  }
  const plural = (n: number, one: string, many = one + "s") => n + " " + (n === 1 ? one : many);
  const phrases: Record<string, (n: number) => string> = {
    hide: (n) => "hides " + plural(n, "block"),
    collapse: (n) => "collapses " + plural(n, "block"),
    move: (n) => "moves " + plural(n, "block"),
    pin: (n) => "pins " + plural(n, "block") + " to the side",
    grid: (n) => "shows " + plural(n, "list") + " as a grid",
    filter: (n) => "filters " + plural(n, "list"),
    text: (n) => "rewords " + plural(n, "block"),
    style: (n) => "restyles " + plural(n, "block"),
    note: (n) => "adds " + plural(n, "note"),
  };
  const parts = [...[...counts].map(([kind, n]) => phrases[kind](n)), ...extras];
  if (!parts.length) return "No changes yet.";
  const text = parts.join(", ");
  return text[0].toUpperCase() + text.slice(1) + ".";
}

export function describeEdit(edit: LayoutEdit, name: string): string {
  const block = quote(name);
  switch (edit.kind) {
    case "hide": return "Hide " + block;
    case "collapse": return "Collapse " + block;
    case "move": return "Move " + block + (edit.side === "before" ? " earlier" : " later") + " among its neighbours";
    case "relocate": return "Move " + block + " into another section";
    case "geometry": return "Resize or reposition " + block;
    case "pin": return "Pin " + block + " to the " + edit.side + " side";
    case "grid": return "Show " + block + " as a grid (" + (edit.columns === "auto" ? "automatic columns" : edit.columns + " columns") + ")";
    case "filter": return (edit.mode === "hide" ? "Hide" : "Dim") + " items containing “" + edit.keywords.join(", ") + "” in " + block;
    case "text": return "Replace the text of " + block;
    case "enhance": {
      const { enhancement } = edit;
      if (enhancement.kind === "headings") return "Add a heading index";
      if (enhancement.kind === "emphasis") return "Emphasize headings";
      const text = enhancement.text.length > 40 ? enhancement.text.slice(0, 40).trimEnd() + "…" : enhancement.text;
      return "Add the note “" + text + "”";
    }
    case "style": {
      const parts: string[] = [];
      const { textSize, width, spacing } = edit.preset;
      if (textSize) parts.push("Text size " + signed(textSize));
      if (width) parts.push("Width " + (width === "full" ? "wide" : width));
      if (spacing) parts.push("Spacing " + spacing);
      return (parts.join(", ") || "Style") + " on " + block;
    }
    case "page": {
      const parts: string[] = [];
      if (edit.reader) parts.push("reader view");
      if (edit.theme) parts.push(edit.theme + " theme");
      return "Page: " + (parts.join(" and ") || "no changes");
    }
  }
}
