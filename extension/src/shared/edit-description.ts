import type { LayoutEdit } from "./layout-authoring";

const quote = (name: string) => "‘" + name + "’";
const signed = (value: number) => (value > 0 ? "+" : "") + value;

/**
 * One edit in plain words, for the advanced edit list. `name` is how the edited block is called
 * on this page (a heading or first words); it is never read from the saved layout, which only
 * holds structural anchors.
 */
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
