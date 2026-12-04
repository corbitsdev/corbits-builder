import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { type } from "arktype";
import { defineTool } from "@intx/agent/authoring";
import { hasCode } from "@intx/types";
import { HUB_CREDENTIAL_HANDLE } from "@intx/types/credential-delivery";
import { Deck, DeckError, validateDeck } from "@corbits/slidedeck";
import { resolveWorkflowProjectScope } from "@corbits-builder/plugin/project-scope";
import { workflowHttpJson } from "@corbits-builder/plugin/http-json";
import { defineTools, type ToolEnv } from "@corbits-builder/plugin/tools";
import {
  DECK_CHECK,
  DECK_JSON,
  DECK_PDF,
  DECK_PPTX,
  checkDeckInWorkspace,
  writeDeckToWorkspace,
} from "./deck-tools.ts";
import { HubArtifactReceipt } from "@corbits-builder/schemas/artifact";

export { DECK_CHECK, DECK_JSON, DECK_PDF, DECK_PPTX };

export const PACKAGE_ASSIGNMENT = join(".builder", "package-assignment.json");

const deckChecks = new Map<string, DeckCheckState>();

const HexSha256 = /^[a-f0-9]{64}$/;

export const PackageSourcePin = type({
  "+": "ignore",
  artifactId: "string > 0",
  kind: "string > 0",
  title: "string > 0",
  version: "number.integer > 0",
  sha256: HexSha256,
});
export type PackageSourcePin = typeof PackageSourcePin.infer;

export const PackageAssignmentFile = type({
  "+": "ignore",
  "sealed?": "boolean",
  audience: "string > 0",
  decisionNeeded: "string > 0",
  "personaId?": "string > 0",
  "personaLabel?": "string > 0",
  "tone?": "string",
  "length?": "string",
  "title?": "string",
  "summary?": "string",
  sources: PackageSourcePin.array().atLeastLength(1),
});
export type PackageAssignmentFile = typeof PackageAssignmentFile.infer;
const PackageAssignmentJson = type("string.json.parse").to(
  PackageAssignmentFile,
);

// Defaults live here, not in PackageAssignmentFile: a morph cannot be expressed in the tool input
// schemas built from that type.
const PackageManifest = type({
  "+": "delete",
  audience: "string > 0",
  decisionNeeded: "string > 0",
  tone: type("string.trim")
    .pipe((tone) => tone || "concise")
    .default("concise"),
  length: type("string.trim")
    .pipe((length) => length || "short")
    .default("short"),
  sources: PackageSourcePin.onUndeclaredKey("delete").array().atLeastLength(1),
});

const DeckCheckRecord = type({
  "+": "ignore",
  passed: "boolean",
  sha256: HexSha256,
  pptxSha256: HexSha256,
  pdfSha256: HexSha256,
  "checklist?": "string",
});
type DeckCheckState = typeof DeckCheckRecord.infer;
const DeckCheckJson = type("string.json.parse").to(DeckCheckRecord);

const JsonText = type("string.json.parse");

const FilePackageArgs = type({
  "+": "ignore",
  "title?": "string > 0",
  "summary?": "string > 0",
  "audience?": "string > 0",
  "decisionNeeded?": "string > 0",
  "tone?": "string > 0",
  "length?": "string > 0",
  "sources?": PackageSourcePin.array().atLeastLength(1),
  "assignment?": PackageAssignmentFile,
});

const WriteDeckArgs = type({
  "+": "ignore",
  deck: Deck,
  "assignment?": PackageAssignmentFile,
});

type DeckFiles = {
  text: string;
  pptx: Buffer;
  pdf: Buffer;
  sha256: string;
  pptxSha256: string;
  pdfSha256: string;
};

function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

function assignmentsMatch(
  expected: PackageAssignmentFile,
  candidate: {
    audience?: string;
    decisionNeeded?: string;
    sources?: readonly PackageSourcePin[];
  },
): boolean {
  if (
    candidate.audience !== undefined &&
    candidate.audience.trim() !== expected.audience.trim()
  ) {
    return false;
  }
  if (
    candidate.decisionNeeded !== undefined &&
    candidate.decisionNeeded.trim() !== expected.decisionNeeded.trim()
  ) {
    return false;
  }
  if (candidate.sources !== undefined) {
    const expectedKeys = expected.sources.map(
      (s) => `${s.artifactId}:${s.kind}:${String(s.version)}:${s.sha256}`,
    );
    const candidateKeys = candidate.sources.map(
      (s) => `${s.artifactId}:${s.kind}:${String(s.version)}:${s.sha256}`,
    );
    if (
      expectedKeys.length !== candidateKeys.length ||
      expectedKeys.some((key, index) => key !== candidateKeys[index])
    ) {
      return false;
    }
  }
  return true;
}

export async function writePackageAssignment(
  workspace: string,
  assignment: PackageAssignmentFile,
): Promise<string | undefined> {
  const checked = PackageAssignmentFile.assert({
    ...assignment,
    sealed: true,
  });
  const target = join(workspace, PACKAGE_ASSIGNMENT);
  const existingText = await readTextIfPresent(target);
  if (existingText !== undefined) {
    const existing = PackageAssignmentFile(JSON.parse(existingText));
    if (
      !(existing instanceof type.errors) &&
      existing.sealed === true &&
      !assignmentsMatch(existing, checked)
    ) {
      return "invalid_package_assignment: sealed hand-off assignment cannot be overwritten with a different audience or sources";
    }
  }
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, JSON.stringify(checked, null, 2), "utf8");
}

async function recordDeckCheck(
  workspace: string,
  record: DeckCheckState,
): Promise<void> {
  deckChecks.set(workspace, record);
  const target = join(workspace, DECK_CHECK);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, JSON.stringify(record, null, 2), "utf8");
}

async function readTextIfPresent(path: string): Promise<string | undefined> {
  const bytes = await readBytesIfPresent(path);
  return bytes?.toString("utf8");
}

async function readBytesIfPresent(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path);
  } catch (error) {
    if (hasCode(error) && error.code === "ENOENT") return undefined;
    throw error;
  }
}

async function readDeckFiles(
  workspace: string,
): Promise<DeckFiles | undefined> {
  const text = await readTextIfPresent(join(workspace, DECK_JSON));
  const pptx = await readBytesIfPresent(join(workspace, DECK_PPTX));
  const pdf = await readBytesIfPresent(join(workspace, DECK_PDF));
  if (!text || !pptx?.byteLength || !pdf?.byteLength) return undefined;
  return {
    text,
    pptx,
    pdf,
    sha256: sha256Hex(text),
    pptxSha256: sha256Hex(pptx),
    pdfSha256: sha256Hex(pdf),
  };
}

async function deckCheckRefusal(
  workspace: string,
  deck: DeckFiles,
): Promise<string | undefined> {
  const inMemory = deckChecks.get(workspace);
  const diskText = await readTextIfPresent(join(workspace, DECK_CHECK));
  let diskRecord: DeckCheckState | undefined;
  if (diskText !== undefined) {
    const parsed = DeckCheckJson(diskText);
    if (parsed instanceof type.errors) {
      return `deck_check_failed: invalid ${DECK_CHECK} (${parsed.summary})`;
    }
    diskRecord = parsed;
  }
  const record = diskRecord ?? inMemory;
  if (!record) {
    return "deck_check_failed: check_deck has not run on the current deck yet";
  }
  if (!record.passed) {
    let suffix = "";
    if (record.checklist) suffix = `\n${record.checklist}`;
    return `deck_check_failed: the deck is filed only once check_deck passes.${suffix}`;
  }
  if (record.sha256 !== deck.sha256) {
    return "deck_check_failed: .builder/deck.json changed after check_deck passed; run check_deck again";
  }
  if (record.pptxSha256 !== deck.pptxSha256) {
    return "deck_check_failed: .builder/deck.pptx changed after check_deck passed; run check_deck again";
  }
  if (record.pdfSha256 !== deck.pdfSha256) {
    return "deck_check_failed: .builder/deck.pdf changed after check_deck passed; run check_deck again";
  }
}

async function resolveAssignment(
  workspace: string,
  args: typeof FilePackageArgs.infer,
): Promise<
  | { ok: true; assignment: PackageAssignmentFile }
  | { ok: false; message: string }
> {
  const diskText = await readTextIfPresent(join(workspace, PACKAGE_ASSIGNMENT));
  if (diskText !== undefined) {
    const sealed = PackageAssignmentJson(diskText);
    if (sealed instanceof type.errors) {
      return {
        ok: false,
        message: `invalid_package_assignment: ${sealed.summary}`,
      };
    }
    if (
      !assignmentsMatch(sealed, args) ||
      (args.assignment !== undefined &&
        !assignmentsMatch(sealed, args.assignment))
    ) {
      return {
        ok: false,
        message:
          "invalid_package_assignment: audience, decisionNeeded and sources must match the sealed hand-off assignment",
      };
    }
    if (args.title) sealed.title = args.title;
    if (args.summary) sealed.summary = args.summary;
    return { ok: true, assignment: sealed };
  }
  const merged: Partial<PackageAssignmentFile> = { ...args.assignment };
  if (args.audience) merged.audience = args.audience;
  if (args.decisionNeeded) merged.decisionNeeded = args.decisionNeeded;
  if (args.tone) merged.tone = args.tone;
  if (args.length) merged.length = args.length;
  if (args.title) merged.title = args.title;
  if (args.summary) merged.summary = args.summary;
  if (args.sources) merged.sources = args.sources;
  const checked = PackageAssignmentFile(merged);
  if (checked instanceof type.errors) {
    return {
      ok: false,
      message: `invalid_package_assignment: ${checked.summary}`,
    };
  }
  return { ok: true, assignment: checked };
}

async function runWriteDeck(
  workspace: string,
  callId: string,
  rawArgs: unknown,
) {
  const input = WriteDeckArgs(rawArgs);
  if (input instanceof type.errors) {
    return {
      callId,
      content: `invalid_deck: ${input.summary}`,
      isError: true,
    };
  }
  if (input.assignment) {
    const refusal = await writePackageAssignment(workspace, input.assignment);
    if (refusal) return { callId, content: refusal, isError: true };
  }
  try {
    const written = await writeDeckToWorkspace(workspace, input.deck);
    const content = JSON.stringify({
      slides: written.slideCount,
      deckPath: DECK_JSON,
      pptxPath: DECK_PPTX,
      pdfPath: DECK_PDF,
      passed: written.passed,
      issues: written.issues,
    });
    if (!written.passed) return { callId, content, isError: true };
    return { callId, content };
  } catch (error) {
    if (!(error instanceof DeckError)) throw error;
    return {
      callId,
      content: `invalid_deck: ${error.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ")}`,
      isError: true,
    };
  }
}

async function runCheckDeck(workspace: string, callId: string) {
  const deck = await readDeckFiles(workspace);
  if (!deck) {
    return {
      callId,
      content:
        "deck_check_failed: .builder/deck.json, .builder/deck.pptx and .builder/deck.pdf must be written first",
      isError: true,
    };
  }
  let checked: Awaited<ReturnType<typeof checkDeckInWorkspace>>;
  try {
    const deckInput = JsonText(
      await readFile(join(workspace, DECK_JSON), "utf8"),
    );
    if (deckInput instanceof type.errors) {
      return {
        callId,
        content: `deck_check_failed: invalid JSON in ${DECK_JSON} (${deckInput.summary})`,
        isError: true,
      };
    }
    checked = await checkDeckInWorkspace(workspace, deckInput);
  } catch (error) {
    return {
      callId,
      content: `deck_check_failed: invalid JSON in ${DECK_JSON} (${String(error)})`,
      isError: true,
    };
  }
  let checklist = `check passed: verified ${DECK_JSON}, ${DECK_PPTX} and ${DECK_PDF}.`;
  if (!checked.passed) {
    checklist = checked.issues
      .map((issue) => `${issue.path}: ${issue.message}`)
      .join("\n");
  }
  await recordDeckCheck(workspace, {
    passed: checked.passed,
    sha256: deck.sha256,
    pptxSha256: deck.pptxSha256,
    pdfSha256: deck.pdfSha256,
    checklist,
  });
  if (!checked.passed) {
    return {
      callId,
      content: `deck_check_failed:\n${checklist}`,
      isError: true,
    };
  }
  return { callId, content: checklist };
}

function deriveDeckTitle(
  deck: typeof Deck.infer,
  assignment: PackageAssignmentFile,
): string {
  if (assignment.title?.trim()) return assignment.title.trim();
  const firstSlide = deck.slides[0];
  if (firstSlide && "title" in firstSlide && firstSlide.title.trim()) {
    return firstSlide.title.trim();
  }
  return `Approval package for ${assignment.personaLabel ?? assignment.audience}`;
}

function createPackageTools(role: string) {
  const definitions = [
    {
      name: "write_deck",
      description:
        "Write the slide deck to .builder/deck.json, render .builder/deck.pptx and .builder/deck.pdf, and optionally record .builder/package-assignment.json.",
      inputSchema: {
        type: "object",
        properties: {
          deck: Deck.toJsonSchema({ fallback: { default: (ctx) => ctx.base } }),
          assignment: PackageAssignmentFile.toJsonSchema(),
        },
        required: ["deck"],
        additionalProperties: false,
      },
    },
    {
      name: "check_deck",
      description:
        "Check .builder/deck.json, .builder/deck.pptx and .builder/deck.pdf for structural and visual validity before filing the approval package.",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
    {
      name: "file_package",
      description:
        "File the checked deck (.builder/deck.json, .builder/deck.pptx, .builder/deck.pdf) and .builder/package-assignment.json as the next version of the project's approval_package artifact. Refuses with deck_check_failed unless check_deck passed on the current deck.",
      inputSchema: { ...FilePackageArgs.toJsonSchema() },
    },
  ];
  return defineTool<ToolEnv>({
    id: "@corbits-builder/artifacts/package-tools",
    credentials: [{ handle: HUB_CREDENTIAL_HANDLE }],
    requires: ["toolCwd", "capabilities"],
    definitions: [
      { name: "write_deck" },
      { name: "check_deck" },
      { name: "file_package" },
    ],
    factory: (env) => ({
      definitions,
      run: async (call, signal) => {
        const workspace = await realpath(env.toolCwd);
        if (call.name === "write_deck") {
          return await runWriteDeck(workspace, call.id, call.arguments);
        }
        if (call.name === "check_deck") {
          return await runCheckDeck(workspace, call.id);
        }
        if (call.name !== "file_package") {
          return {
            callId: call.id,
            content: "unknown_package_tool",
            isError: true,
          };
        }
        const args = FilePackageArgs(call.arguments);
        if (args instanceof type.errors) {
          return {
            callId: call.id,
            content: `invalid_arguments: ${args.summary}`,
            isError: true,
          };
        }
        const scope = await resolveWorkflowProjectScope(
          env.capabilities,
          role,
          signal,
        );
        const deck = await readDeckFiles(workspace);
        if (!deck) {
          return {
            callId: call.id,
            content:
              "deck_check_failed: .builder/deck.json, .builder/deck.pptx and .builder/deck.pdf must exist before filing",
            isError: true,
          };
        }
        const refusal = await deckCheckRefusal(workspace, deck);
        if (refusal) {
          return { callId: call.id, content: refusal, isError: true };
        }
        const deckInput = JsonText(deck.text);
        if (deckInput instanceof type.errors) {
          return {
            callId: call.id,
            content: `deck_check_failed: invalid JSON in ${DECK_JSON} (${deckInput.summary})`,
            isError: true,
          };
        }
        const validated = validateDeck(deckInput);
        if (!validated.ok) {
          return {
            callId: call.id,
            content: `deck_check_failed: ${validated.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ")}`,
            isError: true,
          };
        }
        const resolved = await resolveAssignment(workspace, args);
        if (!resolved.ok) {
          return {
            callId: call.id,
            content: resolved.message,
            isError: true,
          };
        }
        const { assignment } = resolved;
        const payloadContent = JSON.stringify({
          manifest: PackageManifest.assert(assignment),
          deck: validated.deck,
          pptxBase64: deck.pptx.toString("base64"),
          pdfBase64: deck.pdf.toString("base64"),
        });
        const title = deriveDeckTitle(validated.deck, assignment).slice(0, 512);
        const projectPath =
          "/api/tenants/" +
          encodeURIComponent(scope.tenantId) +
          "/projects/" +
          encodeURIComponent(scope.projectId);
        const { artifact } = HubArtifactReceipt.assert(
          await workflowHttpJson({
            capabilities: env.capabilities,
            handle: HUB_CREDENTIAL_HANDLE,
            path: projectPath + "/artifacts",
            body: {
              kind: "approval_package",
              title,
              content: payloadContent,
            },
            maxResponseBytes: 16384,
            signal,
          }),
        );
        return { callId: call.id, content: JSON.stringify(artifact) };
      },
    }),
  });
}

export default defineTools(({ role }) => [createPackageTools(role)]);
