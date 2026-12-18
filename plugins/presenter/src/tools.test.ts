import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  open,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type } from "arktype";
import type { RunHub } from "@corbits-builder/plugin/run-hub";
import type { PluginTool, ToolResult } from "@corbits-builder/plugin/tools";
import tools, {
  DECK_CHECK,
  DECK_JSON,
  DECK_PDF,
  DECK_PPTX,
  writePackageAssignment,
} from "./tools.ts";

const passingDeck = {
  theme: {
    colors: {
      primary: "#2563EB",
      secondary: "#0EA5E9",
      accent: "#F59E0B",
      background: "#FFFFFF",
      text: "#111827",
      muted: "#6B7280",
    },
    fonts: { heading: "Inter", body: "Inter" },
  },
  slides: [
    {
      layout: "title",
      title: "CEO Sign-Off: Phase 1 Kickoff",
      subtitle: "Approve Q3 staffing and scope",
    },
  ],
};

type Filed = { kind: string; title: string; content: string };

// The presenter's tools as the host runs them: arguments checked against each tool's input, every
// call in workspace, and artifacts filed into filed.
function presenter(workspace: string, filed: Filed[] = []) {
  const byName = new Map(
    tools.map((tool): [string, PluginTool] => [tool.name, tool]),
  );
  const hub = {
    fileArtifact: async (artifact: Filed) => {
      filed.push(artifact);
      return {
        artifactId: "pkg-1",
        kind: "approval_package",
        version: 1,
        sha256: "e".repeat(64),
      };
    },
  } as unknown as RunHub;
  return async (name: string, args: unknown = {}) => {
    const tool = byName.get(name);
    if (tool === undefined) throw new Error(`no tool ${name}`);
    const input = tool.input.assert(args);
    const result: ToolResult = await tool.run(input, {
      role: "presenter",
      call: { id: `call-${name}`, name },
      signal: new AbortController().signal,
      hub,
      workspace,
      credentials: {
        http: async () => undefined,
        ssh: async () => undefined,
      },
    });
    if (typeof result === "string") return { content: result };
    if ("pending" in result) throw new Error("no deck tool holds a call");
    return result;
  };
}

const FiledPackage = type({
  kind: "string",
  title: "string",
  content: type("string.json.parse").to({
    manifest: {
      audience: "string",
      decisionNeeded: "string",
      sources: "unknown[]",
    },
    deck: { slides: "unknown[]" },
    pptxBase64: "string",
    pdfBase64: "string",
  }),
});

test("file_package refuses until check_deck passes on the current deck, then files approval_package with pinned sources", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "sb-package-tools-test-"));
  const filed: Filed[] = [];
  const run = presenter(workspace, filed);
  try {
    await writePackageAssignment(workspace, {
      audience: "ceo",
      personaId: "ceo",
      personaLabel: "CEO",
      decisionNeeded: "Approve Q3 staffing and scope",
      tone: "Executive and direct",
      length: "6 slides",
      sources: [
        {
          artifactId: "id-brief",
          kind: "problem_brief",
          title: "Problem Brief",
          version: 2,
          sha256: "1".repeat(64),
        },
      ],
    });

    const wrote = await run("write_deck", { deck: passingDeck });
    expect(wrote.isError).toBeUndefined();
    expect(JSON.parse(String(wrote.content))).toMatchObject({
      slides: 1,
      passed: true,
      issues: [],
    });

    // Filing before check_deck must refuse with deck_check_failed.
    const beforeCheck = await run("file_package");
    expect(beforeCheck.isError).toBe(true);
    expect(beforeCheck.content).toStartWith("deck_check_failed:");
    expect(filed).toHaveLength(0);

    const checked = await run("check_deck");
    expect(checked.isError).toBeUndefined();
    expect(checked.content).toStartWith("check passed:");

    // Mutating deck.json invalidates the check until check_deck runs again.
    await writeFile(
      join(workspace, DECK_JSON),
      JSON.stringify({ ...passingDeck, slides: [...passingDeck.slides] }),
      "utf8",
    );
    const staleCheck = await run("file_package");
    expect(staleCheck.isError).toBe(true);
    expect(staleCheck.content).toStartWith("deck_check_failed:");

    // Writing {"passed":true} without sha256/pptxSha256/pdfSha256 is refused.
    await writeFile(
      join(workspace, DECK_CHECK),
      JSON.stringify({ passed: true }),
      "utf8",
    );
    const hashlessCheck = await run("file_package");
    expect(hashlessCheck.isError).toBe(true);
    expect(hashlessCheck.content).toStartWith("deck_check_failed:");

    // Re-check, then mutate deck.pdf on disk: file_package must refuse because pdfSha256 changed.
    await run("check_deck");
    const originalPdf = await Bun.file(join(workspace, DECK_PDF)).bytes();
    await writeFile(join(workspace, DECK_PDF), "%PDF-1.4\ntampered", "utf8");
    const tamperedPdfRes = await run("file_package");
    expect(tamperedPdfRes.isError).toBe(true);
    expect(tamperedPdfRes.content).toContain(".builder/deck.pdf changed");
    await writeFile(join(workspace, DECK_PDF), originalPdf);

    await run("write_deck", { deck: passingDeck });
    const invalidated = await run("file_package");
    expect(invalidated.isError).toBe(true);
    expect(invalidated.content).toBe(
      "deck_check_failed: check_deck has not run on the current deck yet",
    );
    expect(filed).toHaveLength(0);

    // Re-check and verify file_package refuses overriding sealed audience or sources.
    await run("check_deck");
    const mismatchedAudience = await run("file_package", {
      audience: "investor",
    });
    expect(mismatchedAudience.isError).toBe(true);
    expect(mismatchedAudience.content).toStartWith(
      "invalid_package_assignment:",
    );
    const filing = await run("file_package");
    expect(filing.isError).toBeUndefined();
    expect(JSON.parse(filing.content)).toMatchObject({
      artifactId: "pkg-1",
      kind: "approval_package",
    });
    expect(filed).toHaveLength(1);
    const body = FiledPackage.assert(filed[0]);
    expect(body.kind).toBe("approval_package");
    expect(body.title).toBe("CEO Sign-Off: Phase 1 Kickoff");
    const bundle = body.content;
    expect(bundle.manifest.audience).toBe("ceo");
    expect(bundle.manifest.decisionNeeded).toBe(
      "Approve Q3 staffing and scope",
    );
    expect(bundle.manifest.sources).toEqual([
      {
        artifactId: "id-brief",
        kind: "problem_brief",
        title: "Problem Brief",
        version: 2,
        sha256: "1".repeat(64),
      },
    ]);
    expect(bundle.deck.slides).toHaveLength(1);
    expect(bundle.pptxBase64.length).toBeGreaterThan(100);
    expect(
      Buffer.from(bundle.pdfBase64, "base64").subarray(0, 5).toString("utf8"),
    ).toBe("%PDF-");
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("check_deck reports invalid JSON as such and throws other failures", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "sb-check-deck-errors-"));
  const run = presenter(workspace);
  const checkDeck = () => run("check_deck");

  try {
    await mkdir(join(workspace, ".builder"));
    await writeFile(join(workspace, DECK_PPTX), "pptx");
    await writeFile(join(workspace, DECK_PDF), "pdf");

    await writeFile(join(workspace, DECK_JSON), "{");
    const invalidJson = await checkDeck();
    expect(invalidJson.isError).toBe(true);
    expect(invalidJson.content).toStartWith(
      "deck_check_failed: invalid JSON in .builder/deck.json",
    );

    await symlink("loop.png", join(workspace, "loop.png"));
    await writeFile(
      join(workspace, DECK_JSON),
      JSON.stringify({
        theme: passingDeck.theme,
        slides: [
          { layout: "image", title: "Loop", image: { path: "loop.png" } },
        ],
      }),
    );
    await expect(checkDeck()).rejects.toThrow("ELOOP");
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("check_deck validates the deck.json bytes it hashes", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "sb-check-deck-snapshot-"));
  const run = presenter(workspace);
  const deckText = JSON.stringify(passingDeck);

  try {
    await mkdir(join(workspace, ".builder"));
    await writeFile(join(workspace, DECK_JSON), deckText);
    await writeFile(join(workspace, DECK_PPTX), "pptx");
    // check_deck reads deck.pdf after deck.json and before it validates, so a FIFO there holds the
    // tool in between: opening it to write waits until the tool opens it to read.
    expect(Bun.spawnSync(["mkfifo", join(workspace, DECK_PDF)]).exitCode).toBe(
      0,
    );
    const checking = run("check_deck");
    const pdf = await open(join(workspace, DECK_PDF), "w");
    await writeFile(join(workspace, DECK_JSON), JSON.stringify({ slides: [] }));
    await pdf.writeFile("pdf");
    await pdf.close();

    const checked = await checking;
    expect(checked.content).toStartWith("check passed:");
    const record = JSON.parse(
      await readFile(join(workspace, DECK_CHECK), "utf8"),
    );
    expect(record).toMatchObject({
      passed: true,
      sha256: createHash("sha256").update(deckText).digest("hex"),
    });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
