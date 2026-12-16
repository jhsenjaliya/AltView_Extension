import { afterEach, describe, expect, it, vi } from "vitest";
import { chooseCandidate, describeFingerprint } from "../../src/content/repair-model";
import type { ElementFingerprint } from "../../src/shared/fingerprint";

function fp(over: Partial<ElementFingerprint> = {}): ElementFingerprint {
  return {
    tag: "div", role: "feed", landmark: { tag: "main", role: null, id: "main" }, label: "Search results",
    stableId: "rso", classes: ["g-res", "wide"], parent: { tag: "div", id: "center_col" },
    siblings: { count: 7, index: 2 }, shape: { links: 10, images: 2, headings: 3, items: 8 },
    box: { left: 0.1, width: 0.6, top: 140, height: "xl" }, ...over,
  };
}

interface Stub {
  availability: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  prompt: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
}

function stub(availability: string, answer: string | Error = '{"choice":1}'): Stub {
  const prompt = vi.fn(async () => { if (answer instanceof Error) throw answer; return answer; });
  const destroy = vi.fn();
  const create = vi.fn(async () => ({ prompt, destroy }));
  const api = { availability: vi.fn(async () => availability), create, prompt, destroy };
  (globalThis as unknown as { LanguageModel?: unknown }).LanguageModel = api;
  return api;
}

const signal = () => new AbortController().signal;
const candidates = [fp({ label: "One" }), fp({ label: "Two" }), fp({ label: "Three" })];

afterEach(() => { delete (globalThis as unknown as { LanguageModel?: unknown }).LanguageModel; });

describe("describeFingerprint", () => {
  it("is plain text built from the fingerprint's fields", () => {
    const text = describeFingerprint(fp());
    expect(text.length).toBeLessThanOrEqual(300);
    for (const part of ["div", "feed", "main", "Search results", "rso", "g-res", "center_col", "7", "10 links", "xl"]) {
      expect(text).toContain(part);
    }
    expect(text).not.toMatch(/[<>]/);
  });

  it("stays within 300 characters for the largest fingerprint", () => {
    const long = "x".repeat(80);
    const big = fp({
      tag: long, role: long, label: long, stableId: long, classes: Array(5).fill(long),
      landmark: { tag: long, role: long, id: long }, parent: { tag: long, id: long },
    });
    expect(describeFingerprint(big).length).toBeLessThanOrEqual(300);
  });

  it("handles a fingerprint with no optional fields", () => {
    const text = describeFingerprint(fp({ role: null, landmark: null, stableId: null, classes: [], shape: undefined, box: undefined, label: "" }));
    expect(text).toContain("div");
    expect(text).not.toContain("undefined");
    expect(text).not.toContain("null");
  });
});

describe("chooseCandidate", () => {
  it.each(["downloadable", "downloading", "unavailable"])("is unavailable when the model is %s, and never creates a session", async (state) => {
    const api = stub(state);
    expect(await chooseCandidate(fp(), candidates, signal())).toBe("unavailable");
    expect(api.create).not.toHaveBeenCalled();
  });

  it("is unavailable without a LanguageModel", async () => {
    expect(await chooseCandidate(fp(), candidates, signal())).toBe("unavailable");
  });

  it("is unavailable when availability() throws", async () => {
    const api = stub("available");
    api.availability.mockRejectedValue(new Error("boom"));
    expect(await chooseCandidate(fp(), candidates, signal())).toBe("unavailable");
    expect(api.create).not.toHaveBeenCalled();
  });

  it("prompts with the saved description and numbered candidates, constrained to a choice", async () => {
    const api = stub("available");
    const saved = fp({ label: "Saved label" });
    await chooseCandidate(saved, candidates, signal());
    const [text, options] = api.prompt.mock.calls[0] as [string, { responseConstraint: unknown }];
    expect(text).toContain(describeFingerprint(saved));
    expect(text).toContain("Labels may be in any language.");
    candidates.forEach((candidate, index) => expect(text).toContain(`${index + 1}. ${describeFingerprint(candidate)}`));
    expect(text).not.toContain("4. ");
    expect(options.responseConstraint).toEqual({
      type: "object",
      properties: { choice: { enum: [1, 2, 3, "none"] } },
      required: ["choice"],
      additionalProperties: false,
    });
  });

  it("keeps the prompt small for five candidates", async () => {
    const api = stub("available");
    const long = "y".repeat(80);
    const big = fp({ label: long, stableId: long, classes: Array(5).fill(long), parent: { tag: long, id: long } });
    await chooseCandidate(big, Array(5).fill(big), signal());
    expect((api.prompt.mock.calls[0] as [string])[0].length).toBeLessThanOrEqual(2_000);
  });

  it("uses the same options as the settings model and checks availability with them", async () => {
    const api = stub("available");
    await chooseCandidate(fp(), candidates, signal());
    const options = {
      expectedInputs: [{ type: "text", languages: ["en"] }],
      expectedOutputs: [{ type: "text", languages: ["en"] }],
    };
    expect(api.availability).toHaveBeenCalledWith(options);
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining(options));
  });

  it("returns the chosen number", async () => {
    stub("available", '{"choice":2}');
    expect(await chooseCandidate(fp(), candidates, signal())).toBe(2);
  });

  it.each([
    ['{"choice":"none"}'], ['{"choice":9}'], ['{"choice":0}'], ['{"choice":1.5}'], ['{"choice":"2"}'],
    ["{}"], ["null"], ["not json"], [""],
  ])("treats %s as none", async (answer) => {
    stub("available", answer);
    expect(await chooseCandidate(fp(), candidates, signal())).toBe("none");
  });

  it("treats a rejected prompt as none", async () => {
    stub("available", new Error("model crashed"));
    expect(await chooseCandidate(fp(), candidates, signal())).toBe("none");
  });

  it("treats a rejected create as none", async () => {
    const api = stub("available");
    api.create.mockRejectedValue(new Error("no session"));
    expect(await chooseCandidate(fp(), candidates, signal())).toBe("none");
  });

  it("destroys the session in every case", async () => {
    for (const answer of ['{"choice":1}', '{"choice":"none"}', "junk", new Error("x")]) {
      const api = stub("available", answer);
      await chooseCandidate(fp(), candidates, signal());
      expect(api.destroy).toHaveBeenCalledTimes(1);
    }
  });

  it("passes the signal to create and prompt", async () => {
    const api = stub("available");
    const own = signal();
    await chooseCandidate(fp(), candidates, own);
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ signal: own }));
    expect(api.prompt).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal: own }));
  });
});
