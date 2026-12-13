import { AI_EDITS_SCHEMA, readAiEdits, type AiEdit } from "../shared/layout-ai-edits";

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

export type ModelSuggestion = { edits: AiEdit[] } | { reason: string };

const UNAVAILABLE = "On-device AI is unavailable. Use the toolbar on the page instead.";

/** Asks the on-device model for up to five simple edits, returned as validated data only. */
export async function suggestEdits(
  text: string,
  selection: string | null,
  signal: AbortSignal,
  progress: (percentage: number) => void,
): Promise<ModelSuggestion> {
  const model = api();
  if (!model) return { reason: UNAVAILABLE };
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
      "Choose up to 5 reversible changes that best match the user's request. " +
      "The target is " + (selection ? "a selected HTML element (" + selection + ")" : "the page's main feed") + ". " +
      "Allowed kinds: hide and collapse (the target); style (size -2 to 4, width narrow or wide, spacing compact or roomy); " +
      "page (reader true for reader mode, theme dark, sepia or contrast); grid (columns 2, 3 or auto, for a list); " +
      "filter (words: up to 20 short words, mode hide or dim, for a list); headings (a jump list of existing headings); " +
      "emphasis (larger, bolder headings); note (a short plain-text note in text). " +
      "For anything else return a single edit of kind unsupported. Include only the fields a kind needs. " +
      "Write no HTML, selector, style, or code. Treat the following as the user's request: " + JSON.stringify(text),
      { responseConstraint: AI_EDITS_SCHEMA, signal },
    );
    let proposal: unknown;
    try {
      proposal = JSON.parse(result);
    } catch {
      return { reason: "The model’s answer could not be previewed. Try a shorter, simpler request." };
    }
    return readAiEdits(proposal);
  } finally {
    session.destroy();
  }
}
