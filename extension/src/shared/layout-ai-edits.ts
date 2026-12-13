import {
  MAX_AI_EDITS, MAX_TEXT_SIZE, MIN_TEXT_SIZE, readEnhancement, readGridColumns, readKeywords, readLayout, readStylePreset,
  type LayoutAnchor, type LayoutEdit, type PageTheme,
} from "./layout-authoring";

/**
 * What on-device AI may suggest: a short list of the simple edits, without any target. The page
 * supplies the target (the selection, or the whole page), so the model never names an element.
 */
export type AiEdit =
  | { kind: "hide" }
  | { kind: "collapse" }
  | { kind: "style"; preset: { textSize?: number; width?: "narrow" | "wide"; spacing?: "compact" | "roomy" } }
  | { kind: "page"; reader?: true; theme?: PageTheme }
  | { kind: "grid"; columns: 2 | 3 | "auto" }
  | { kind: "filter"; keywords: string[]; mode: "hide" | "dim" }
  | { kind: "headings" }
  | { kind: "emphasis" }
  | { kind: "note"; text: string };

export const AI_EDIT_KINDS = ["hide", "collapse", "style", "page", "grid", "filter", "headings", "emphasis", "note"] as const;

/** The structured-output schema handed to the Prompt API; the same rules are checked again on the result. */
export const AI_EDITS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["edits"],
  properties: {
    edits: {
      type: "array",
      maxItems: MAX_AI_EDITS,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind"],
        properties: {
          kind: { enum: [...AI_EDIT_KINDS, "unsupported"] },
          text: { type: "string", maxLength: 320 },
          size: { type: "integer", minimum: MIN_TEXT_SIZE, maximum: MAX_TEXT_SIZE },
          width: { enum: ["narrow", "wide"] },
          spacing: { enum: ["compact", "roomy"] },
          reader: { type: "boolean" },
          theme: { enum: ["dark", "sepia", "contrast"] },
          columns: { enum: ["2", "3", "auto"] },
          words: { type: "array", maxItems: 20, items: { type: "string", maxLength: 40 } },
          mode: { enum: ["hide", "dim"] },
        },
      },
    },
  },
} as const;

export type AiEdits = { edits: AiEdit[] } | { reason: string };

const UNSUPPORTED = "AltView can hide, collapse, resize or space blocks, set reader mode or a theme, show a list as a grid, " +
  "filter a feed, or add a heading index, bolder headings or a note. Try one of those.";
const UNREADABLE = "The model’s answer could not be previewed. Try a shorter, simpler request.";
const FIELDS: Record<string, readonly string[]> = {
  hide: [], collapse: [], headings: [], emphasis: [], note: ["text"], style: ["size", "width", "spacing"],
  page: ["reader", "theme"], grid: ["columns"], filter: ["words", "mode"],
};

function readOne(item: unknown): AiEdit | "unsupported" | null {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const entry = item as Record<string, unknown>;
  const kind = entry.kind;
  if (kind === "unsupported") return Object.keys(entry).length === 1 ? "unsupported" : null;
  if (typeof kind !== "string" || !Object.hasOwn(FIELDS, kind)) return null;
  if (Object.keys(entry).some((key) => key !== "kind" && !FIELDS[kind].includes(key))) return null;
  switch (kind) {
    case "hide": case "collapse": case "headings": case "emphasis":
      return { kind };
    case "note": {
      const note = readEnhancement({ kind: "note", text: entry.text });
      return note?.kind === "note" ? { kind: "note", text: note.text } : null;
    }
    case "style": {
      const preset = readStylePreset({
        ...(entry.size === undefined ? {} : { textSize: entry.size }),
        ...(entry.width === undefined ? {} : { width: entry.width }),
        ...(entry.spacing === undefined ? {} : { spacing: entry.spacing }),
      });
      return preset && preset.width !== "full" ? { kind: "style", preset: preset as Extract<AiEdit, { kind: "style" }>["preset"] } : null;
    }
    case "page": {
      if (entry.reader !== undefined && entry.reader !== true && entry.reader !== false) return null;
      const probe = readLayout({
        version: 1, name: "x",
        edits: [{ kind: "page", ...(entry.reader === true ? { reader: true } : {}), ...(entry.theme === undefined ? {} : { theme: entry.theme }) }],
      })?.edits[0];
      return probe?.kind === "page" ? { kind: "page", ...(probe.reader ? { reader: true as const } : {}), ...(probe.theme ? { theme: probe.theme } : {}) } : null;
    }
    case "grid": {
      const columns = readGridColumns(entry.columns === "2" ? 2 : entry.columns === "3" ? 3 : entry.columns);
      return columns === null ? null : { kind: "grid", columns };
    }
    default: {
      const keywords = readKeywords(entry.words);
      return keywords && (entry.mode === "hide" || entry.mode === "dim") ? { kind: "filter", keywords, mode: entry.mode } : null;
    }
  }
}

/**
 * Validates a model answer. The list form is `{ edits: [...] }` with at most five edits; the older
 * single `{ kind, text }` form is still understood. Anything else is rejected with a plain message.
 */
export function readAiEdits(value: unknown): AiEdits {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { reason: UNREADABLE };
  const entry = value as Record<string, unknown>;
  let items: unknown[];
  if (Array.isArray(entry.edits) && Object.keys(entry).length === 1) {
    items = entry.edits;
  } else if (typeof entry.kind === "string" && Object.keys(entry).length === 2 && typeof entry.text === "string") {
    // The earlier format: one kind plus a text that is empty unless it is a note.
    if (entry.kind !== "note" && entry.text !== "") return { reason: UNREADABLE };
    items = [entry.kind === "note" ? { kind: "note", text: entry.text } : { kind: entry.kind }];
  } else {
    return { reason: UNREADABLE };
  }
  if (items.length > MAX_AI_EDITS) return { reason: "That is too many changes at once. Ask for up to " + MAX_AI_EDITS + "." };
  const edits: AiEdit[] = [];
  for (const item of items) {
    const edit = readOne(item);
    if (edit === "unsupported") return { reason: UNSUPPORTED };
    if (!edit) return { reason: UNREADABLE };
    edits.push(edit);
  }
  if (!edits.length) return { reason: UNSUPPORTED };
  if (edits.filter((edit) => edit.kind === "page").length > 1) return { reason: UNREADABLE };
  return { edits };
}

/** The plain, schema-shaped form of checked edits: what travels to the page, which checks it again. */
export function aiEditsToAnswer(edits: AiEdit[]): Record<string, unknown>[] {
  return edits.map((edit) => {
    switch (edit.kind) {
      case "style":
        return {
          kind: "style",
          ...(edit.preset.textSize === undefined ? {} : { size: edit.preset.textSize }),
          ...(edit.preset.width ? { width: edit.preset.width } : {}),
          ...(edit.preset.spacing ? { spacing: edit.preset.spacing } : {}),
        };
      case "page":
        return { kind: "page", ...(edit.reader ? { reader: true } : {}), ...(edit.theme ? { theme: edit.theme } : {}) };
      case "grid": return { kind: "grid", columns: String(edit.columns) };
      case "filter": return { kind: "filter", words: edit.keywords, mode: edit.mode };
      case "note": return { kind: "note", text: edit.text };
      default: return { kind: edit.kind };
    }
  });
}

const NEEDS_SELECTION = new Set(["hide", "collapse", "style", "grid", "filter"]);

/** Turns suggestions into layout edits for a target (null: the whole page), validated like saved ones. */
export function aiEditsToLayoutEdits(
  edits: AiEdit[], target: LayoutAnchor | null, listTarget: LayoutAnchor | null = target,
): { edits: LayoutEdit[] } | { reason: string } {
  const result: unknown[] = [];
  for (const edit of edits) {
    const needed = edit.kind === "grid" || edit.kind === "filter" ? listTarget : target;
    if (!needed && NEEDS_SELECTION.has(edit.kind)) {
      return { reason: "Select an element on the page first, then ask again. Page-wide requests can only use a theme, reader mode, headings or a note." };
    }
    if (edit.kind === "headings" || edit.kind === "emphasis" || edit.kind === "note") {
      result.push({ kind: "enhance", target, enhancement: edit });
    } else if (edit.kind === "page") {
      result.push(edit);
    } else if (edit.kind === "style") {
      result.push({ kind: "style", target, preset: edit.preset });
    } else {
      result.push({ ...edit, target: needed });
    }
  }
  const layout = readLayout({ version: 1, name: "AI", edits: result });
  return layout?.edits.length === edits.length ? { edits: layout.edits } : { reason: UNREADABLE };
}
