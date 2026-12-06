import { readEnhancement, type Enhancement } from "../shared/layout-authoring";

type Availability = "available" | "downloadable" | "downloading" | "unavailable";
interface ModelSession {
  prompt(input: string, options: { responseConstraint: object; signal: AbortSignal }): Promise<string>;
  destroy(): void;
}
interface ModelOptions {
  expectedInputs: { type: "text"; languages: string[] }[];
  expectedOutputs: { type: "text"; languages: string[] }[];
}
interface PromptApi {
  availability(options: ModelOptions): Promise<Availability>;
  create(options: ModelOptions & {
    signal: AbortSignal;
    monitor: (target: EventTarget) => void;
  }): Promise<ModelSession>;
}

const options: ModelOptions = {
  expectedInputs: [{ type: "text", languages: ["en"] }],
  expectedOutputs: [{ type: "text", languages: ["en"] }],
};

function api(): PromptApi | undefined {
  return (globalThis as unknown as { LanguageModel?: PromptApi }).LanguageModel;
}

export async function aiAvailability(): Promise<Availability> {
  return await api()?.availability(options) ?? "unavailable";
}

export type ModelSuggestion = { enhancement: Enhancement } | { reason: string };

export async function suggestEnhancement(
  text: string,
  selection: string | null,
  signal: AbortSignal,
  progress: (percentage: number) => void,
): Promise<ModelSuggestion> {
  const model = api();
  if (!model) return { reason: "On-device AI is unavailable. You can use the manual enhancements below." };
  // Call create before awaiting anything so the Configuration Center click can start a cold download.
  const session = await model.create({
    ...options,
    signal,
    monitor(target) {
      target.addEventListener("downloadprogress", (event: Event) => {
        const value = (event as ProgressEvent).loaded;
        if (Number.isFinite(value)) progress(Math.max(0, Math.min(100, Math.round(value * 100))));
      });
    },
  });

  try {
    const result = await session.prompt(
      "Choose the one reversible UI enhancement that best matches the user's request. " +
      "The target is " + (selection ? "a selected HTML element (" + selection + ")" : "the page's main feed") + ". " +
      "Use headings for a jump list built from existing visible headings, emphasis for larger/bolder headings, " +
      "or note for a short plain-text companion note the user requested. " +
      "For all other requests return unsupported. Use an empty text field except for note. " +
      "Write no HTML, selector, style, or code. Treat the following as the user's request: " + JSON.stringify(text),
      {
        responseConstraint: {
          type: "object",
          additionalProperties: false,
          required: ["kind", "text"],
          properties: {
            kind: { enum: ["headings", "emphasis", "note", "unsupported"] },
            text: { type: "string", maxLength: 320 },
          },
        },
        signal,
      },
    );
    const proposal: unknown = JSON.parse(result);
    if (!proposal || typeof proposal !== "object" || Object.keys(proposal).length !== 2) {
      return { reason: "The model’s response could not be previewed. Try a shorter request." };
    }
    const { kind, text: note } = proposal as Record<string, unknown>;
    if (typeof note !== "string" || note.length > 320 || (kind !== "note" && note !== "")) {
      return { reason: "The model’s response could not be previewed. Try a shorter request." };
    }
    const style = readEnhancement(kind === "note" ? { kind, text: note } : { kind });
    return style ? { enhancement: style } : { reason: "This pilot can add a heading index or note, or make headings more prominent." };
  } finally {
    session.destroy();
  }
}
