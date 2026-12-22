import { type } from "arktype";
import {
  StartRefusal,
  defineStarter,
  type Filed,
} from "@corbits-builder/plugin";
import type { ApprovalPackageManifest } from "@corbits-builder/schemas/artifact";

const Present = type({
  audience: "string",
  decisionNeeded: "string",
  kinds: "string[]",
  tone: "string",
  length: "string",
  instruction: "string",
});
type Present = typeof Present.infer;

// Who the deck is for and the versions it was made from, the chosen design among them. The
// stakeholder-approvals screens match reviewers to decks by it.
function manifest(input: Present, filed: Filed): ApprovalPackageManifest {
  const kinds = [...new Set(input.kinds)];
  if (filed.versions.has("design")) kinds.push("design");
  const sources = kinds.map((kind) => {
    const version = filed.versions.get(kind);
    if (!version)
      throw new StartRefusal(
        `${kind}_not_filed: write and file the ${kind} first`,
      );
    return { ...version, kind, title: filed.document(version).title };
  });
  const { audience, decisionNeeded, tone, length } = input;
  return { audience, decisionNeeded, tone, length, sources };
}

function assignment(input: Present, filed: Filed) {
  const made = manifest(input, filed);
  const covered = made.sources
    .filter(({ kind }) => kind !== "design")
    .map((source) => `- ${filed.document(source).path}: ${source.title}`);
  const design = filed.versions.get("design");
  const notes = design && filed.document(design).path;
  const theme = notes
    ? `Take the theme from the chosen design: ${notes} and ${notes.replace("DESIGN.md", "tokens.css")}.`
    : "No design is chosen yet, so pick a plain theme that suits the audience.";
  return [
    `Make a deck for ${input.audience}. The decision you need from them: ${input.decisionNeeded}`,
    `Tone: ${input.tone}. Length: ${input.length}.`,
    `What the person asked for, in the coordinator's words:\n${input.instruction.trim()}`,
    `Make the case from these filed documents:\n${covered.join("\n")}`,
    theme,
    "Write the deck to out/deck.json, then run bun .inputs/deck.js. It checks the deck and, when it passes, writes out/index.html (what the person sees), out/deck.pptx and out/deck.pdf. Fix what it reports and run it again until it passes.",
    `Also write this to out/manifest.json exactly as it is:\n${JSON.stringify(made, null, 1)}`,
  ].join("\n\n");
}

// One presenter per audience. The manifest holds the deck back until each document it covers is
// approved.
export default defineStarter(
  type({ "+": "reject", workflow: "'presenter'" }),
  Present,
  async ({ workflow }, input, project) => ({
    runs: [
      await project.deploy({
        workflow,
        correlation: "presenter-" + input.audience,
        assignment: (filed) => assignment(input, filed),
      }),
    ],
    notStarted: [],
  }),
);
