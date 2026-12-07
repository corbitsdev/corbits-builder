import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import type { ArtifactRef } from "@corbits-builder/schemas/artifact";
import type { CheckDetail } from "@corbits-builder/schemas/check-detail";
import type { ToolCall, ToolResult } from "@intx/types/runtime";
import {
  prepareDesignSubmission,
  readDesignFiles,
} from "../artifacts/design-draft.ts";
import type { PreparedDesignSubmission } from "../artifacts/design-tools.ts";
import {
  checkDesignDefinition,
  DESIGN_DOC,
  DESIGN_PREVIEW_SHOTS,
  designChangedDuringCheck,
  designCheckRunning,
  designPreviewNote,
  DESIGNS,
} from "../config/design.ts";

type Run = (
  signal: AbortSignal,
) => Promise<{ exitCode: number | null; output: string }>;
// designChosen: the hub chose the filed option as the design itself, approvals being left to Builder.
type Filed = { artifact: ArtifactRef; designChosen?: true };
type FileDesign = (
  submission: PreparedDesignSubmission,
  signal: AbortSignal,
) => Promise<Filed>;
type ToolResultBlocks = Extract<ToolResult["content"], unknown[]>;
type Submitted = { passed: true; checklist: string; filed: Filed };
type Previewed = {
  passed: true;
  preview: true;
  checklist: string;
  images: ToolResultBlocks;
};
type Result =
  | Submitted
  | Previewed
  | { passed: false; checklist: string; retryable?: true };
export type DesignSubmission = ReturnType<typeof createDesignSubmission>;

export const CHECK_DESIGN_TOOL = checkDesignDefinition.name;

export const touchesDesigns = (workspace: string, path: string) => {
  const at = relative(workspace, resolve(workspace, path));
  return at === DESIGN_DOC || at.startsWith(DESIGNS + sep);
};

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function hashDesignFiles(files: Readonly<Record<string, Buffer>>): string {
  const hash = createHash("sha256");
  for (const path of Object.keys(files).sort()) {
    hash.update(path);
    hash.update("\0");
    hash.update(files[path]!);
    hash.update("\0");
  }
  return hash.digest("hex");
}

async function cleanupPreviewScreenshots(workspace: string): Promise<void> {
  await Promise.all(
    DESIGN_PREVIEW_SHOTS.map((shot) =>
      rm(join(workspace, shot.path), { force: true }).catch(() => undefined),
    ),
  );
}

async function readPreviewScreenshots(
  workspace: string,
): Promise<ToolResultBlocks> {
  const blocks: ToolResultBlocks = [];
  for (const shot of DESIGN_PREVIEW_SHOTS) {
    const target = join(workspace, shot.path);
    try {
      const png = await readFile(target);
      if (png.length === 0) continue;
      blocks.push({ type: "text", text: shot.label });
      blocks.push({
        type: "image",
        source: {
          kind: "base64",
          mimeType: "image/png",
          data: png.toString("base64"),
        },
      });
    } catch {
      // Screenshot absent when a stub check runner did not render previews.
    } finally {
      await rm(target, { force: true }).catch(() => undefined);
    }
  }
  return blocks;
}

// Every check_design result is check-app's output, with a validation or filing problem merged in or
// the filed receipt appended, so the designer sees all of it from one call.
function checklist(
  output: string,
  outcome?: { issue: string } | { artifact: ArtifactRef },
): string {
  const trimmed = output.trim();
  if (!outcome) return trimmed;
  if ("artifact" in outcome)
    return `${trimmed}\nFiled design_option: ${JSON.stringify(outcome.artifact)}`;
  const detail = outcome.issue.replace(/^invalid_design:\s*/, "");
  const rewritten = trimmed.replace(
    /^check passed\b[^\n]*/,
    `check failed: ${outcome.issue}`,
  );
  if (trimmed.includes(detail)) return rewritten;
  return `${rewritten}\n✗ ${outcome.issue}`;
}

export function createDesignSubmission(
  workspace: string,
  run: Run,
  file: FileDesign,
  options?: { previewImages?: boolean },
) {
  const previewImages = options?.previewImages ?? true;
  let active: AbortController | undefined;
  let previewedHash: string | undefined;
  let lastSuccess: { hash: string; result: Submitted } | undefined;

  const execute = async (signal: AbortSignal): Promise<Result> => {
    let files: Awaited<ReturnType<typeof readDesignFiles>>;
    try {
      files = await readDesignFiles(workspace);
    } catch (error) {
      signal.throwIfAborted();
      // A model retries an absolute path it is shown verbatim, so name the file from the workspace.
      const message = messageOf(error).replaceAll(workspace + sep, "");
      return { passed: false, checklist: `check failed: ${message}` };
    }
    signal.throwIfAborted();
    const hash = hashDesignFiles(files);
    if (lastSuccess && lastSuccess.hash === hash) return lastSuccess.result;
    let checked: { exitCode: number | null; output: string };
    try {
      checked = await run(signal);
    } catch (error) {
      signal.throwIfAborted();
      checked = {
        exitCode: 1,
        output: `check-app did not run: ${messageOf(error)}`,
      };
    }
    signal.throwIfAborted();
    let submission: PreparedDesignSubmission;
    try {
      submission = prepareDesignSubmission(files);
    } catch (error) {
      signal.throwIfAborted();
      return {
        passed: false,
        checklist: checklist(checked.output, { issue: messageOf(error) }),
      };
    }
    if (checked.exitCode !== 0)
      return { passed: false, checklist: checklist(checked.output) };
    try {
      if (hashDesignFiles(await readDesignFiles(workspace)) !== hash)
        return {
          passed: false,
          retryable: true,
          checklist: designChangedDuringCheck,
        };
      signal.throwIfAborted();
      if (previewImages && previewedHash !== hash) {
        const images = await readPreviewScreenshots(workspace);
        if (images.length > 0) {
          previewedHash = hash;
          const previewChecklist = checklist(checked.output).replace(
            /^check passed\b[^\n]*/,
            "preview ready (visual review required — not filed yet):",
          );
          return {
            passed: true,
            preview: true,
            checklist: `${previewChecklist}\n${designPreviewNote}`,
            images,
          };
        }
      } else {
        await cleanupPreviewScreenshots(workspace);
      }
      const filed = await file(submission, signal);
      const result: Submitted = {
        passed: true,
        filed,
        checklist: checklist(checked.output, { artifact: filed.artifact }),
      };
      lastSuccess = { hash, result };
      return result;
    } catch (error) {
      signal.throwIfAborted();
      return {
        passed: false,
        retryable: true,
        checklist: checklist(checked.output, { issue: messageOf(error) }),
      };
    }
  };

  const submit = async (caller: AbortSignal): Promise<Result> => {
    caller.throwIfAborted();
    active = new AbortController();
    try {
      return await execute(AbortSignal.any([caller, active.signal]));
    } finally {
      active = undefined;
    }
  };

  return {
    async run(call: ToolCall, signal: AbortSignal): Promise<ToolResult> {
      // Interchange runs one reply's tool calls in parallel. The refusal carries no check detail, so
      // the director keeps judging the reply by the check that ran.
      if (active) return { callId: call.id, content: designCheckRunning };
      const result = await submit(signal);
      if (result.passed && "preview" in result) {
        return {
          callId: call.id,
          content: [{ type: "text", text: result.checklist }, ...result.images],
          detail: { checkPassed: true, filed: false },
        };
      }
      const detail: CheckDetail = {
        checkPassed: result.passed,
        filed: result.passed,
      };
      if (result.passed && result.filed.designChosen)
        detail.designChosen = true;
      if (!result.passed && !result.retryable) {
        return {
          callId: call.id,
          content: result.checklist,
          isError: true,
          detail,
        };
      }
      return { callId: call.id, content: result.checklist, detail };
    },
    dispose() {
      active?.abort();
    },
  };
}
