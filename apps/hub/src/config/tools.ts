// What the model reads of the hub's own tools: their descriptions, the notes on their fields, and
// the answers they give that are words rather than data.
import { INPUTS_DIRECTORY } from "@corbits-builder/schemas/app-files";
import type { WriterDocumentKind } from "@corbits-builder/schemas/artifact";

export const shellCommands = (commands: readonly string[]) =>
  commands.length === 0
    ? ""
    : ` Builder adds ${commands.join(" and ")} to PATH: each is a shell command to run here like any other, and --help says what it does.`;

const REPORT_VALUES_EXAMPLE =
  '{ "values": [{ "name": "stack.language", "value": "TypeScript" }] }';

export const REPORT_VALUES_DESCRIPTION = `Save project values you learned while working, each as a name and its value, such as ${REPORT_VALUES_EXAMPLE}. Your assignment lists the values your work saves and what each holds; a name it does not list is refused, with the names it saves, and nothing is saved.`;

export const privateReportValues = (names: readonly string[]) =>
  [
    "Nothing was saved (private_value).",
    ...names.map(
      (name) =>
        `${name}: is private; only the person or the plugin's own tools save it, so leave it to them.`,
    ),
  ].join("\n");

export const emptyReportValues = (names: readonly string[]) =>
  [
    "Nothing was saved (no_value).",
    ...names.map(
      (name) =>
        `${name}: has no value; give what you learned, or leave it out to keep what is saved.`,
    ),
  ].join("\n");

export const invalidReportValues = (issues: string) =>
  `Nothing was saved: pass the values as ${REPORT_VALUES_EXAMPLE}; ${issues}`;

/** Why the hub saved none of the values, field by field, as the agent can correct it. */
export const refusedReportValues = (
  code: string,
  issues: readonly { path: string; message: string }[],
  hint: string | undefined,
) =>
  [
    `Nothing was saved (${code}).`,
    ...issues.map(({ path, message }) => `${path}: ${message}`),
    ...(hint === undefined ? [] : [hint]),
    "Call again with only the values your assignment lists, each of the type it names.",
  ].join("\n");

/** Why a run may not save a value, with the names it may save as they are spelled. */
export function notWrittenValue(
  name: string,
  action: string,
  writes: readonly string[],
) {
  // A specialist that wrote stack_language for stack.language resent it until it was stopped.
  const loose = (each: string) => each.toLowerCase().replace(/[^a-z0-9]/g, "");
  const meant = writes.find((each) => loose(each) === loose(name));
  const named = writes.map((each) => `\`${each}\``).join(", ");
  const saves =
    writes.length > 0 ? `It saves only ${named}.` : "It saves no values.";
  return meant === undefined
    ? `is not a value ${action} saves. ${saves}`
    : `is not a value ${action} saves; did you mean \`${meant}\`? ${saves}`;
}

export const notReadValue = (action: string) =>
  `is not a value ${action} reads`;

export const actionNotInstalled = (action: string) =>
  `${action} is not installed, so this run reads and saves no values.`;

export const folderNotWritable = (action: string) =>
  `${action} can write to no folder of the app, so this run saves none.`;

export const credentialNotProvisioned = (action: string, name: string) =>
  `${action} does not provision ${name}, so this run neither asks for nor changes it.`;

export const kindNotFiled = (role: string, kind: string) =>
  `A ${role} run files no ${kind}, so nothing was filed.`;

export const QUESTION_DESCRIPTION =
  "Ask the person one or more questions and wait for their answers. Use it only when the work would be done differently depending on the answer, and never for a choice an action has a screen for: open that screen with execute instead. The result is { answers: [{ question, answer: [the chosen labels or what they typed, then anything they added in their own words] }] } in the order asked, or { reply } when the person wrote back instead of answering; a reply is their answer in their own words.";

export const QUESTION_FIELDS = {
  questions: {
    about: "The questions to ask, in the order the person reads them.",
    fields: {
      question: {
        about: "The full question, as you would ask it in conversation.",
      },
      header: {
        about:
          "Two or three words naming the topic, such as Pages or Sign-in, shown above the question.",
      },
      options: {
        about:
          "The answers to pick from, the one you recommend first. Leave it empty only for an answer that has to be free text, such as a name.",
        fields: {
          label: {
            about:
              "The answer in a few words. End the recommended option's label with (Recommended).",
          },
          description: {
            about: "One plain sentence on what picking it means for the work.",
          },
        },
      },
      multiple: {
        about:
          "Set it to true when several options can all be true at once, such as which features or pages to include. Leave it out when the options rule each other out.",
      },
      custom: {
        about:
          "On unless set: the person may type their own answer instead, so never add an Other option. Set it to false only when the answer must be one of the options.",
      },
    },
  },
};

export const REPORT_BLOCKED_DESCRIPTION = [
  "Report that something outside your control stops your task, so Builder ends your run as blocked and tells the coordinator why.",
  "Use it when the same thing failed twice for a reason you cannot change, such as a refusal that says trying again will not help, or when something your task needs does not exist.",
  "Do not use it for work that is only unfinished or hard: keep working. Do not use it to ask the person something: that question goes in your hand-back.",
  "It is your last call: Builder ends the run once it is recorded, and the coordinator reads what blocked you and what you tried.",
].join(" ");

export const REPORT_BLOCKED_FIELDS = {
  reason: {
    about:
      "One or two plain sentences on what stops the work, such as the refusal you got and what it refused.",
  },
  tried: { about: "What you already tried, in a sentence or two." },
};

export const BLOCK_RECORDED =
  "Recorded. Builder ends your run as blocked and tells the coordinator what stops the work.";

export const readSkillDescription = (
  skills: readonly { name: string; description: string }[],
) =>
  [
    "Read a skill: tested instructions for one kind of work. Pass name to get its instructions; pass file as well to read one of the reference files they name. A long file comes in numbered parts, and part reads the next one.",
    ...skills.map(({ name, description }) => `- ${name}: ${description}`),
  ].join("\n");

export const noSkill = (asked: string, names: readonly string[]) =>
  `no skill named ${asked}; skills: ${names.join(", ")}`;

export const noSkillFile = (
  skill: string,
  file: string,
  files: readonly string[],
) => `${skill} has no file ${file}; files: ${files.join(", ")}`;

export const skillPart = (part: number, parts: number) =>
  part < parts
    ? `[part ${part} of ${parts}; read_skill with part ${part + 1} for the rest]`
    : `[part ${part} of ${parts}, the end]`;

export const SAVED_RESULT_DESCRIPTION =
  "Read back the whole of an earlier tool result that was trimmed or cut short, with line numbers. Pass the tool-output:///... URI its note gives.";

export const SAVED_RESULT_FIELDS = {
  path: { about: "The tool-output:///... URI the note gives." },
  offset: { about: "The first line to read, counted from 0." },
  limit: { about: "The most lines to return." },
};

export const SAVED_RESULT_ONLY =
  "read_file here reads only a saved result: pass the tool-output:///... URI its note gives.";

export const savedResultMissing = (uri: string) =>
  `No saved result at ${uri}. Pass the tool-output:///... URI exactly as its note gives it.`;

export const INPUT_READ_DESCRIPTION = `Read a document inside ${INPUTS_DIRECTORY} with line numbers, or read back the whole of an earlier tool result that was trimmed or cut short. For a saved result, pass the tool-output:///... URI its note gives.`;

export const INPUT_SEARCH_DESCRIPTION = `Find files matching a glob pattern inside ${INPUTS_DIRECTORY}.`;

export const INPUT_PATH_REFUSED = `read_file here reads a file inside ${INPUTS_DIRECTORY} or a tool-output:///... URI; that path is neither.`;

// The most file names a missing-file answer lists.
const MAX_LISTED_FILES = 20;

export function missingInputFile(raw: string, available: readonly string[]) {
  if (available.length === 0)
    return `No such file in ${INPUTS_DIRECTORY}: ${raw}. ${INPUTS_DIRECTORY} is empty.`;
  const shown = available.slice(0, MAX_LISTED_FILES);
  const extra = available.length - shown.length;
  if (extra > 0)
    return `No such file in ${INPUTS_DIRECTORY}: ${raw}. Available files: ${shown.join(", ")} (${extra} more).`;
  return `No such file in ${INPUTS_DIRECTORY}: ${raw}. Available files: ${shown.join(", ")}.`;
}

export const READ_ARTIFACT_DESCRIPTION =
  "List first, then read by kind. With no arguments it lists the project:\n- each filed document's kind, title, artifactId, current version, the version the person approved (approvedVersion) and how many questions its current version leaves open for the person;\n- inFlight, the specialists' runs still open. Each has its status, pending until its first assignment arrives and running after, and is working (mid-turn) or waiting (between turns). Once it has acted it has progress: its turns so far, its latest tool calls as tool and target, the files it has written, and when it last acted;\n- failed, the latest runs that stopped on an error, with when and why. They deliver nothing more;\n- awaitingApproval, the kinds of filed documents waiting for the person's approval (never approved, or rewritten by a plan step since the last approval);\n- appBuilt, whether the project's code (the document of kind app) has had its first build: a version filed after a passing check or brought in by import;\n- preferenceGuidance, the person's standing settings for how they want to work. They apply until the person says otherwise: what they tell you in the conversation overrides a setting.\nWith a kind from that list it returns that document's content, with the open questions that version leaves for the person. A long document comes in numbered parts.";

export const READ_ARTIFACT_FIELDS = {
  kind: {
    about:
      "The kind of the document to read, as the list names it. Leave out kind and artifactId to list the project.",
  },
  artifactId: {
    about:
      "The id of the document to read, in place of kind. Set it for a document you were given by its id, such as a file the person attached; otherwise read by kind.",
  },
  version: {
    about:
      "The version to read. Set it only for an earlier version; leave it out for the current one.",
  },
  part: {
    about:
      "The numbered part of a long document to read. Set it to read the part after the one you have; leave it out for the first.",
  },
};

// The person asked to approve a document decides from its summary on the card, so none is filed
// without one.
const IN_SHORT =
  "content opens with ## In short: two to four one-line bullets written for the person deciding whether to approve it, who may read nothing else: what it concludes, decides or leaves out, specific to this document, with no counts and nothing about the document itself.";

const OPEN_QUESTIONS =
  "openQuestions lists each question the document leaves for the person to answer, as its Open questions section asks them: a short id, the question as they would read it, whyItBlocks, and suggestedAnswers, your recommendation first. A version written without openQuestions leaves none open.";

// Each writer's document by name.
const WRITER_DOCUMENTS: Record<WriterDocumentKind, string> = {
  product_requirements: "product requirements",
  build_plan: "build plan",
};

export const writerWriteDescription = (kind: WriterDocumentKind) =>
  [
    `Write the next version of the ${WRITER_DOCUMENTS[kind]}. The hub assigns its id, version and sha256 and returns them. Writing a version is not approval.`,
    OPEN_QUESTIONS,
    IN_SHORT,
  ].join("\n");

export const DOCUMENT_WRITE_DESCRIPTION = [
  "Write the next version of the document your task names. kind is the kind your task names: a short lowercase slug such as competitor_analysis, the same for every version. title is its title, and content is the document itself as markdown sections. The hub assigns its id, version and sha256 and returns them. Writing a version is not approval.",
  OPEN_QUESTIONS,
  IN_SHORT,
].join("\n");

export const NOT_FILED_WITHOUT_SUMMARY = `not_filed: nothing was filed, as the document has no summary. A document's ${IN_SHORT} Call write_artifact again with it.`;

export const unchangedDocument = (kind: string, version: number) =>
  `unchanged: version ${version} of this ${kind} already has exactly this content; the earlier write succeeded`;
