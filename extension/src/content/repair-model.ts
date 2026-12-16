import type { ElementFingerprint } from "../shared/fingerprint";
import { languageModel, MODEL_OPTIONS } from "../shared/language-model";
import type { Chooser } from "./repair";

const MAX_DESCRIPTION = 300;

/** Page-derived text is flattened to one plain line and cut short, so it cannot bloat or restructure the prompt. */
function plain(value: string, max: number): string {
  const text = value.replace(/[<>"`\\]/g, "").replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max).trim() : text;
}

function withId(tag: string, id: string | null): string {
  return plain(tag, 16) + (id ? "#" + plain(id, 24) : "");
}

/**
 * A short plain-text description of an element for the model, built only from the fingerprint's own fields
 * (never page HTML): tag, role, landmark, label, id, up to five classes, parent, position among siblings, the
 * rough shape counts and where it sits. At most 300 characters.
 */
export function describeFingerprint(fp: ElementFingerprint): string {
  const parts: string[] = [plain(fp.tag, 16) + (fp.role ? " role=" + plain(fp.role, 16) : "")];
  if (fp.landmark) {
    parts.push("in " + withId(fp.landmark.tag, fp.landmark.id) + (fp.landmark.role ? " role=" + plain(fp.landmark.role, 16) : ""));
  }
  const label = plain(fp.label, 60);
  if (label) parts.push(`label "${label}"`);
  if (fp.stableId) parts.push("id " + plain(fp.stableId, 24));
  const classes = fp.classes.slice(0, 5).map((name) => plain(name, 16)).filter(Boolean);
  if (classes.length > 0) parts.push("classes " + classes.join(" "));
  parts.push("parent " + withId(fp.parent.tag, fp.parent.id));
  parts.push(`child ${fp.siblings.index + 1} of ${fp.siblings.count}`);
  if (fp.shape) {
    parts.push(`${fp.shape.links} links, ${fp.shape.images} images, ${fp.shape.headings} headings, ${fp.shape.items} items`);
  }
  if (fp.box) {
    const { left, width, top, height } = fp.box;
    parts.push(`${Math.round(left * 100)}% from left, ${Math.round(width * 100)}% wide, top ${Math.round(top)}px, size ${height}`);
  }
  return parts.join("; ").slice(0, MAX_DESCRIPTION);
}

/**
 * Asks the on-device model which candidate is the saved element, only when the model is already downloaded
 * (never starts a download). The model can only answer a candidate number or "none"; any other outcome is "none".
 * Resolves "unavailable", without creating a session, when the model cannot be used right now.
 */
export const chooseCandidate: Chooser = async (saved, candidates, signal) => {
  const model = languageModel();
  if (!model) return "unavailable";
  try {
    if (await model.availability(MODEL_OPTIONS) !== "available") return "unavailable";
  } catch {
    return "unavailable";
  }
  const numbers = candidates.map((_, index) => index + 1);
  const schema = {
    type: "object",
    properties: { choice: { enum: [...numbers, "none"] } },
    required: ["choice"],
    additionalProperties: false,
  };
  const prompt = "Which candidate is the same page element as the saved one? Answer its number, or \"none\" if unsure. " +
    "Labels may be in any language.\n" +
    "Saved: " + describeFingerprint(saved) + "\n" +
    "Candidates:\n" + candidates.map((candidate, index) => `${index + 1}. ${describeFingerprint(candidate)}`).join("\n");
  let session: Awaited<ReturnType<typeof model.create>> | undefined;
  try {
    session = await model.create({ ...MODEL_OPTIONS, signal, monitor() {} });
    const answer = JSON.parse(await session.prompt(prompt, { responseConstraint: schema, signal })) as { choice?: unknown };
    const choice = answer?.choice;
    return typeof choice === "number" && Number.isInteger(choice) && choice >= 1 && choice <= candidates.length ? choice : "none";
  } catch {
    return "none";
  } finally {
    session?.destroy();
  }
};
