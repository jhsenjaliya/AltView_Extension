/** Typings and options for Chrome's on-device Prompt API (`LanguageModel`), shared by every caller. */
export type Availability = "available" | "downloadable" | "downloading" | "unavailable";

export interface InitialPromptMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ModelSession {
  prompt(input: string, options?: { responseConstraint?: object; signal?: AbortSignal }): Promise<string>;
  promptStreaming?(input: string, options?: { signal?: AbortSignal }): AsyncIterable<string>;
  clone?(options?: { signal?: AbortSignal }): Promise<ModelSession>;
  destroy(): void;
}

export interface ModelOptions {
  expectedInputs: { type: "text"; languages: string[] }[];
  expectedOutputs: { type: "text"; languages: string[] }[];
}

export interface PromptApi {
  availability(options: ModelOptions): Promise<Availability>;
  create(options: ModelOptions & {
    signal?: AbortSignal;
    monitor?: (target: EventTarget) => void;
    initialPrompts?: InitialPromptMessage[];
  }): Promise<ModelSession>;
}

export const MODEL_OPTIONS: ModelOptions = {
  expectedInputs: [{ type: "text", languages: ["en"] }],
  expectedOutputs: [{ type: "text", languages: ["en"] }],
};

export function languageModel(): PromptApi | undefined {
  return (globalThis as unknown as { LanguageModel?: PromptApi }).LanguageModel;
}
