import { createHash } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isApproved, type LiveApp } from "@corbits-builder/schemas/artifact";
import type {
  PlanViewChild,
  PlanViewStep,
} from "@corbits-builder/schemas/plan";
import {
  type DesignedFormFactors,
  formFactorText,
  WEB_APP,
} from "@corbits-builder/plugin";
import { DESIGN_INPUTS, inputPath, isInputKind } from "./inputs.ts";
import type { Artifact, ProjectData, RunRecord } from "./project-types.ts";
import type { Question } from "./project.ts";

export const FULL_MAP_MAX_BYTES = 12_288;
export const COMPACT_MAP_MAX_BYTES = 4_096;
const COMPACT_FOOTER =
  "_Full map: .builder/MAP.md | Plan: builder set_plan | Agents: builder agents list_";

export type ProjectMapInput = {
  data: ProjectData;
  planSteps?: readonly PlanViewStep[];
  pendingArtifactId?: string;
  openQuestions?: readonly Question[];
  preview?: LiveApp;
  appFiles?: readonly string[];
  revision?: number;
  formFactors?: DesignedFormFactors | undefined;
};

export type ProjectMap = { markdown: string; compact: string; hash: string };

const utf8Bytes = (text: string) => Buffer.byteLength(text, "utf8");
const clipChars = (text: string, max: number) => {
  const clean = text.replaceAll("\n", " ").trim();
  return clean.length <= max
    ? clean
    : `${clean.slice(0, Math.max(0, max - 1))}…`;
};

function fitLines(
  lines: readonly string[],
  maxBytes: number,
  overflow?: (omitted: number) => string,
): string[] {
  const kept: string[] = [];
  let used = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const extra = utf8Bytes(kept.length > 0 ? `\n${line}` : line);
    if (used + extra <= maxBytes) {
      kept.push(line);
      used += extra;
      continue;
    }
    if (!overflow) break;
    const note = overflow(lines.length - i);
    while (kept.length > 0 && used + utf8Bytes(`\n${note}`) > maxBytes)
      used -= utf8Bytes(
        kept.length > 1 ? `\n${kept.pop() ?? ""}` : (kept.pop() ?? ""),
      );
    if (used + utf8Bytes(kept.length > 0 ? `\n${note}` : note) <= maxBytes)
      kept.push(note);
    break;
  }
  return kept;
}

const capUtf8 = (text: string, maxBytes: number) =>
  utf8Bytes(text) <= maxBytes
    ? text
    : fitLines(text.split("\n"), maxBytes).join("\n");

function questionLabel(question: Question): string {
  const { asked } = question;
  if ("plugin" in asked && "action" in asked)
    return `${asked.plugin} ${asked.action}`;
  if (
    "header" in asked &&
    typeof asked.header === "string" &&
    asked.header.trim() !== ""
  )
    return asked.header;
  if (
    "question" in asked &&
    typeof asked.question === "string" &&
    asked.question.trim() !== ""
  )
    return asked.question;
  return "open question";
}

function artifactPath(artifact: Artifact): string {
  if (artifact.kind === "design") return ".inputs/design/";
  if (artifact.kind === "app") return "app/";
  if (artifact.kind === "material") return `.inputs/files/${artifact.title}`;
  if (artifact.versions.at(-1)?.files)
    return `.inputs/saved/${artifact.artifactId}/`;
  if (artifact.kind === "file")
    return `.inputs/saved/${artifact.artifactId}.md`;
  return isInputKind(artifact.kind)
    ? inputPath(artifact.kind)
    : `.inputs/${artifact.kind}.md`;
}

function renderOpenCards(
  questions: readonly Question[],
  maxBytes: number,
): string[] {
  if (questions.length === 0) return [];
  return [
    "## Open Cards",
    ...fitLines(
      questions.map(
        (q) => `- ${q.id}: ${clipChars(questionLabel(q), 80)} [open]`,
      ),
      maxBytes,
    ),
  ];
}

function renderPlan(
  data: ProjectData,
  planSteps: readonly PlanViewStep[] | undefined,
  compact: boolean,
): string[] {
  const children: PlanViewChild[] = planSteps
    ? planSteps.flatMap((step) => ("steps" in step ? step.steps : [step]))
    : [];
  if (children.length > 0) {
    const line = (step: PlanViewChild) =>
      `- [${step.state}] ${clipChars(step.title, 72)} (${step.plugin} ${step.action})`;
    const done =
      compact && children.length > 6
        ? children.filter((step) => step.finished).length
        : 0;
    const rows =
      done > 0
        ? [
            `- (+${String(done)} earlier steps done/skipped)`,
            ...children.filter((s) => !s.finished).map(line),
          ]
        : children.map(line);
    return ["## Plan", ...(compact ? fitLines(rows, 700) : rows)];
  }
  const stored = data.plan?.steps ?? [];
  if (stored.length === 0) return [];
  const rows = stored.map(
    (step) =>
      `- [${step.skipped ? "skipped" : "planned"}] ${clipChars(step.title, 72)} (${"plugin" in step ? `${step.plugin} ${step.action}` : `save ${step.kind}`})`,
  );
  return ["## Plan", ...(compact ? fitLines(rows, 700) : rows)];
}

function renderRules(data: ProjectData, compact: boolean): string[] {
  if (data.rules.length === 0) return [];
  const rows = data.rules.map(
    (rule) => `- ${rule.id}: ${clipChars(rule.rule, 100)}`,
  );
  return [
    "## Rules",
    ...(compact
      ? fitLines(
          rows,
          500,
          (n) => `- (+${String(n)} more rules in .builder/MAP.md)`,
        )
      : rows),
  ];
}

function renderArtifacts(
  { data, pendingArtifactId }: ProjectMapInput,
  compact: boolean,
): string[] {
  const visible = data.artifacts.filter(
    (a) => a.kind !== "design_option" && a.versions.length > 0,
  );
  if (visible.length === 0) return [];
  const ordered = [
    ...visible.filter((a) => a.kind !== "file"),
    ...visible.filter((a) => a.kind === "file"),
  ];
  const rows = ordered.map((artifact) => {
    const version = artifact.versions.at(-1)?.version ?? 0;
    let approval = "filed";
    if (isApproved({ ...artifact, version }))
      approval = `approved v${String(artifact.approvedVersion)}`;
    else if (artifact.artifactId === pendingArtifactId) approval = "pending";
    return `- ${artifact.artifactId} v${String(version)} (${approval}) ${artifact.kind} "${clipChars(artifact.title, 48)}" -> ${artifactPath(artifact)}`;
  });
  if (!compact) return ["## Filed Artifacts", ...rows];
  const capped =
    rows.length > 12
      ? [
          ...rows.slice(0, 12),
          `- (+${String(rows.length - 12)} more artifacts in .builder/MAP.md)`,
        ]
      : rows;
  return ["## Filed Artifacts", ...fitLines(capped, 750)];
}

// What the project is designed for, and what that means for the build plan and the coder's
// instruction, which the coordinator writes. A project with no form factor saved has no such section.
function renderFormFactors({ data, formFactors }: ProjectMapInput): string[] {
  if (formFactors === undefined) return [];
  const design = data.artifacts.find(({ kind }) => kind === "design");
  const version = design?.versions.at(-1);
  const { held, lacking } = formFactors;
  const notWeb = [...held, ...lacking]
    .filter(({ key }) => key !== WEB_APP)
    .map(({ label }) => label);
  return [
    "## Form Factors",
    ...held.map(
      (part) =>
        `- ${formFactorText(part)}: in design "${clipChars(design?.title ?? "", 48)}" v${String(version?.version ?? 0)} -> ${DESIGN_INPUTS}/${part.folder}`,
    ),
    ...lacking.map(
      (part) => `- ${formFactorText(part)}: no approved design yet`,
    ),
    "Each in the design is a product to build: name it this way, with its version and folder, in the build plan and in the coder's instruction.",
    ...(held.length === 0 || lacking.length === 0
      ? []
      : [
          "Those can be built now. The others wait for a design and the coder is told not to build them, so tell the person which is which.",
        ]),
    ...(notWeb.length === 0
      ? []
      : [
          `The design is HTML only to show the screens; it does not make ${notWeb.join(" or ")} a web page. A starter that makes a web app, which a skill or a search may name, is only for ${WEB_APP}. A form factor brings no stack and no starter is required: give the stack in the build plan, and say so there if the person chose the web.`,
        ]),
  ];
}

function formatRun(run: RunRecord): string {
  let detail: string = run.status;
  if (run.status === "paused" && run.pausedReason)
    detail = `paused (${clipChars(run.pausedReason, 48)})`;
  else if (run.status === "failed" && run.error)
    detail = `failed (${clipChars(run.error, 48)})`;
  return `- ${run.runId} (${run.plugin} ${run.action}): ${detail}${run.lastActivity ? ` | last: ${clipChars(run.lastActivity, 48)}` : ""}`;
}

function renderAgents(data: ProjectData, compact: boolean): string[] {
  if (data.runs.length === 0) return [];
  const active = data.runs.filter(
    (run) => run.status === "running" || run.status === "paused",
  );
  const finished = data.runs.filter(
    (run) => run.status !== "running" && run.status !== "paused",
  );
  const rows = [...active, ...finished.slice(compact ? -2 : -10)].map(
    formatRun,
  );
  return rows.length === 0
    ? []
    : ["## Agents", ...(compact ? fitLines(rows, 500) : rows)];
}

function runCommandOf(raw: unknown): string {
  if (typeof raw === "string") return raw.trim();
  if (
    typeof raw === "object" &&
    raw !== null &&
    "command" in raw &&
    typeof raw.command === "string"
  )
    return raw.command.trim();
  return "";
}

function renderAppPreview(
  data: ProjectData,
  preview: LiveApp | undefined,
  appFiles: readonly string[] | undefined,
  compact: boolean,
): string[] {
  const rows: string[] = [];
  if (preview) {
    rows.push(
      `- Preview: ${preview.state}${preview.url ? ` at ${preview.url}` : ""}${preview.error ? ` (${clipChars(preview.error, 80)})` : ""}`,
    );
    if (!compact && preview.log)
      for (const line of preview.log.slice(-8))
        rows.push(`  ${clipChars(line, 120)}`);
  }
  const runCmd = runCommandOf(data.values["stack.run"]);
  if (runCmd !== "") rows.push(`- Run: ${clipChars(runCmd, 80)}`);
  const files = appFiles ?? [];
  if (files.length > 0) {
    const cap = compact ? 12 : 120;
    const shown = files.slice(0, cap);
    rows.push(
      compact
        ? `- Key paths (${String(files.length)}): ${shown.join(", ")}`
        : `- App files (${String(files.length)}):`,
    );
    if (!compact) for (const file of shown) rows.push(`  - ${file}`);
    if (files.length > cap)
      rows.push(`- (+${String(files.length - cap)} more files)`);
  }
  return rows.length === 0
    ? []
    : ["## App & Preview", ...(compact ? fitLines(rows, 750) : rows)];
}

export function buildProjectMap(input: ProjectMapInput): ProjectMap {
  const header =
    input.revision !== undefined
      ? `# Project Map (rev ${String(input.revision)})`
      : "# Project Map";
  const questions = input.openQuestions ?? [];
  const render = (compact: boolean) =>
    [
      [header],
      renderOpenCards(questions, compact ? 350 : 1_024),
      renderPlan(input.data, input.planSteps, compact),
      renderRules(input.data, compact),
      renderArtifacts(input, compact),
      renderFormFactors(input),
      renderAgents(input.data, compact),
      renderAppPreview(input.data, input.preview, input.appFiles, compact),
      ...(compact ? [[COMPACT_FOOTER]] : []),
    ]
      .filter((section) => section.length > 0)
      .map((section) => section.join("\n"))
      .join("\n\n");
  const markdown = `${capUtf8(render(false), FULL_MAP_MAX_BYTES - 1)}\n`;
  const compact = `<project-map>\n${capUtf8(render(true), COMPACT_MAP_MAX_BYTES - utf8Bytes("<project-map>\n\n</project-map>"))}\n</project-map>`;
  return {
    markdown,
    compact,
    hash: createHash("sha256").update(compact).digest("hex"),
  };
}

export async function writeProjectMap(
  workspaceRoot: string,
  markdown: string,
): Promise<void> {
  const dir = join(workspaceRoot, ".builder");
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `.MAP.md.${crypto.randomUUID()}.tmp`);
  await writeFile(temp, markdown, "utf8");
  await rename(temp, join(dir, "MAP.md"));
}
