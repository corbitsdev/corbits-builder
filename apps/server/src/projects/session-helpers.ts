import { rm } from "node:fs/promises";
import { dirname } from "node:path";
import { serveTargetHttp } from "@corbits-builder/isolation/host";
import type {
  Target,
  TargetFactory,
  TargetOptions,
} from "@corbits-builder/isolation/target";
import type { HostTool } from "@corbits-builder/isolation/tools";
import {
  BUILDER_NOTE_LEAD,
  type GivenQuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import { type } from "arktype";
import { execute, executePause } from "../plugins/execute.ts";
import { adapter, FEEDBACK_APPROVE_LABEL } from "../coordinator/commands.ts";
import type { BuilderPreferences } from "../settings/settings-records.ts";
import type { Input, Project, Question, RunRecord } from "./project.ts";
import { newId, now, type SessionContext } from "./shared.ts";

const FeedbackResumeCall = type({
  command: "'feedback'",
  kind: "'bug' | 'feedback'",
  title: "string > 0",
  body: "string > 0",
});

const UnknownArray = type("unknown[]");

export async function openContainerSandbox(
  create: TargetFactory,
  tools: readonly HostTool[],
  options: Omit<TargetOptions, "token" | "hostPort" | "hostToken">,
  containerBridge = true,
): Promise<{ target: Target; close: () => Promise<void> }> {
  let target: Target | undefined;
  const httpHost = await serveTargetHttp(() => tools, {
    containerBridge,
    shown: (text) => target?.modelText(text) ?? text,
  });
  try {
    target = await create({
      ...options,
      token: httpHost.token,
      hostPort: httpHost.port,
      hostToken: httpHost.token,
    });
  } catch (cause) {
    await httpHost.close();
    throw cause;
  }
  return {
    target,
    close: async () => {
      await target.close?.();
      await httpHost.close();
      await rm(dirname(options.paths.socket), { recursive: true, force: true });
    },
  };
}

export function preferenceValues(
  prefs: Readonly<BuilderPreferences>,
): Record<string, unknown> {
  return {
    ...(prefs.personality !== undefined
      ? { "persona.personality": prefs.personality }
      : {}),
    ...(prefs.verbosity !== undefined
      ? { "persona.verbosity": prefs.verbosity }
      : {}),
    ...(prefs.technicalSpeak !== undefined
      ? { "persona.technicalSpeak": prefs.technicalSpeak }
      : {}),
  };
}

export function approvalPreferencesSection(
  prefs: Readonly<BuilderPreferences>,
): string {
  const lines: string[] = [];
  if (prefs.askBeforeDesign === true) {
    lines.push("- Ask the person to confirm before starting design work.");
  } else if (prefs.askBeforeDesign === false) {
    lines.push(
      "- Proceed with design work without asking for confirmation first.",
    );
  }
  if (prefs.askBeforeBuild === true) {
    lines.push(
      "- Ask the person to confirm before starting build or implementation work.",
    );
  } else if (prefs.askBeforeBuild === false) {
    lines.push(
      "- Proceed with build and implementation work without asking for confirmation first.",
    );
  }
  return lines.length === 0
    ? ""
    : ["## Approval preferences", ...lines].join("\n");
}

// What the coordinator reads after its turn, when several things arrived while it worked: each in
// order, a person's message marked as theirs, as a Builder note already is.
export function inboxText(inputs: readonly Input[]) {
  const [only] = inputs;
  if (inputs.length === 1 && only) return only.text;
  const parts = inputs.map((input) =>
    input.type === "message" ? `From the person: ${input.text}` : input.text,
  );
  return [
    `${String(inputs.length)} messages arrived while you worked, oldest first.`,
    ...parts,
  ].join("\n\n---\n\n");
}

// What the coordinator hears after a server restart: the messages its lost turns were handling, and
// the agents the restart paused.
export function restartNote(
  lost: readonly { text: string }[],
  paused: readonly RunRecord[],
) {
  if (lost.length === 0 && paused.length === 0) return undefined;
  const parts = ["The server restarted."];
  if (lost.length > 0)
    parts.push(
      `Your turn on these was lost; builder agents list and .builder/MAP.md give the current state to continue from:\n${lost.map(({ text }) => `> ${text.replace(BUILDER_NOTE_LEAD, "")}`).join("\n")}`,
    );
  if (paused.length > 0)
    parts.push(
      `Paused: ${paused.map((run) => run.runId).join(", ")}. Continue or stop each with builder agents.`,
    );
  return parts.join("\n\n");
}

async function handleFeedbackAnswer(
  project: Project,
  call: Record<string, unknown>,
  given: GivenQuestionAnswer,
): Promise<string> {
  const parsed = FeedbackResumeCall(call);
  if (parsed instanceof type.errors)
    throw new Error(`invalid feedback call: ${parsed.summary}`);
  const { kind, title, body } = parsed;
  const approved =
    "answers" in given &&
    Array.isArray(given.answers["confirm"]) &&
    given.answers["confirm"].includes(FEEDBACK_APPROVE_LABEL);
  if (!approved)
    return `The person did not approve submitting the ${kind} report "${title}". Nothing was submitted.`;
  const stored = UnknownArray(project.data.values["feedback.reports"]);
  const existing = stored instanceof type.errors ? [] : stored;
  const report = { id: newId("fb"), kind, title, body, approvedAt: now() };
  await project.record({
    type: "values.saved",
    values: { "feedback.reports": [...existing, report] },
  });
  return `Recorded the person-approved ${kind} report "${title}" as ${report.id}.`;
}

export async function validateShownArtifacts(
  project: Project,
  approves: readonly { artifactId: string; version: number }[],
) {
  for (const shown of approves) {
    const artifact = project.artifact(shown.artifactId);
    if (!artifact) throw new Error(`${shown.artifactId} is not filed`);
    if (!artifact.versions.some((each) => each.version === shown.version)) {
      throw new Error(
        `${shown.artifactId} has no version ${String(shown.version)}`,
      );
    }
    if (artifact.kind === "design_option") {
      const read = await project.content(artifact, shown.version);
      if (!read)
        throw new Error(
          `${shown.artifactId} has no version ${String(shown.version)}`,
        );
    }
  }
}

export async function approveShownArtifact(
  project: Project,
  { artifactId, version }: { artifactId: string; version: number },
) {
  const artifact = project.artifact(artifactId);
  if (!artifact) throw new Error(`${artifactId} is not filed`);
  if (artifact.kind !== "design_option")
    return project.approve(artifactId, version, "screen");
  const read = await project.content(artifact, version);
  if (!read) throw new Error(`${artifactId} has no version ${String(version)}`);
  const design = await project.file({
    kind: "design",
    title: artifact.title,
    content: read.content,
    ...(read.version.files ? { files: read.version.files } : {}),
  });
  await project.approve(design.artifactId, design.version, "screen");
}

export async function resumeQuestionAnswer(
  session: SessionContext,
  resume: NonNullable<Question["resume"]>,
  given: GivenQuestionAnswer,
): Promise<string> {
  try {
    if (resume.call["command"] === "feedback") {
      return await handleFeedbackAnswer(session.project, resume.call, given);
    }
    if (resume.mode !== "rerun") return "";
    const pause = await executePause(
      session.catalog,
      adapter(session),
      resume.call,
    );
    if (typeof pause === "string")
      return `With that answer, your execute call was refused: ${pause}`;
    if (pause !== undefined) {
      await session.project.ask({
        asked: {
          plugin: pause.plugin,
          action: pause.action,
          input: pause.input,
        },
        resume: { mode: pause.resume, call: resume.call },
      });
      return `With that answer, opened ${pause.plugin} ${pause.action} for the person. Wait for their answer.`;
    }
    const ran = await execute(session.catalog, adapter(session), resume.call);
    return `With that answer, your execute call ran: ${ran.content}`;
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : String(cause);
    return `Resuming the previous call failed: ${error}`;
  }
}
