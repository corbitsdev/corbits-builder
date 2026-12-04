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
import { createRuntimeCapabilities } from "@intx/types/runtime-capabilities";
import type { NativeSpecialistDeployment } from "@corbits-builder/schemas/native-specialist";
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

const deployment: NativeSpecialistDeployment = {
  source: {
    kind: "asset",
    assetId: "asset",
    package: { format: "tarball" },
  },
  entry: "entry",
  pin: "@corbits-builder/presenter@1.0.0",
  sourceOfferingIds: ["offering"],
  defaultSourceOfferingId: "offering",
};

const PostedPackage = type({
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
  const posted: { path: string; body: unknown }[] = [];
  const fetch = async (path: string, init: RequestInit) => {
    if (path === "/api/workflow-project-scope") {
      return Response.json({
        tenantId: "tenant-1",
        projectId: "00000000-0000-4000-8000-000000000001",
        domain: "example.invalid",
        role: "presenter",
        workflows: {
          "writer-product-requirements": deployment,
          "writer-build-plan": deployment,
          "writer-document": deployment,
          reviewer: deployment,
          coder: deployment,
          designer: deployment,
          presenter: deployment,
        },
        openNetwork: false,
        firstBuild: false,
        toolchains: { paths: [], dataDir: "/unused" },
        build: {
          assetDirectory: "/tmp",
          browserCli: "/tmp/browser",
          childPath: "/tmp/child",
          dependencyRoots: ["/tmp"],
          ripgrepPath: "/tmp/rg",
          runtimeVersion: "1.0.0",
        },
      });
    }
    if (path.endsWith("/artifacts") && init.method === "POST") {
      const body = JSON.parse(String(init.body));
      posted.push({ path, body });
      return Response.json({
        artifact: {
          artifactId: "pkg-1",
          kind: "approval_package",
          version: 1,
          sha256: "e".repeat(64),
        },
      });
    }
    return Response.json({ code: "unexpected_route" }, { status: 404 });
  };
  const capabilities = createRuntimeCapabilities({
    credentials: {
      resolve: async () => ({
        kind: "http",
        dispose: async () => undefined,
        fetch,
      }),
    },
  });
  const [packageTools] = tools({
    role: "presenter",
  });
  if (packageTools === undefined) throw new Error("package_tools_missing");
  const runner = packageTools({
    toolCwd: workspace,
    capabilities,
  } as never);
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

    const wrote = await runner.run(
      { id: "w1", name: "write_deck", arguments: { deck: passingDeck } },
      new AbortController().signal,
    );
    expect(wrote.isError).toBeUndefined();
    expect(JSON.parse(String(wrote.content))).toMatchObject({
      slides: 1,
      passed: true,
      issues: [],
    });

    // Filing before check_deck must refuse with deck_check_failed.
    const beforeCheck = await runner.run(
      { id: "f1", name: "file_package", arguments: {} },
      new AbortController().signal,
    );
    expect(beforeCheck.isError).toBe(true);
    expect(beforeCheck.content).toStartWith("deck_check_failed:");
    expect(posted).toHaveLength(0);

    const checked = await runner.run(
      { id: "c1", name: "check_deck", arguments: {} },
      new AbortController().signal,
    );
    expect(checked.isError).toBeUndefined();
    expect(checked.content).toStartWith("check passed:");

    // Mutating deck.json invalidates the check until check_deck runs again.
    await writeFile(
      join(workspace, DECK_JSON),
      JSON.stringify({ ...passingDeck, slides: [...passingDeck.slides] }),
      "utf8",
    );
    const staleCheck = await runner.run(
      { id: "f2", name: "file_package", arguments: {} },
      new AbortController().signal,
    );
    expect(staleCheck.isError).toBe(true);
    expect(staleCheck.content).toStartWith("deck_check_failed:");

    // Writing {"passed":true} without sha256/pptxSha256/pdfSha256 is refused.
    await writeFile(
      join(workspace, DECK_CHECK),
      JSON.stringify({ passed: true }),
      "utf8",
    );
    const hashlessCheck = await runner.run(
      { id: "f2b", name: "file_package", arguments: {} },
      new AbortController().signal,
    );
    expect(hashlessCheck.isError).toBe(true);
    expect(hashlessCheck.content).toStartWith("deck_check_failed:");

    // Re-check, then mutate deck.pdf on disk: file_package must refuse because pdfSha256 changed.
    await runner.run(
      { id: "c2a", name: "check_deck", arguments: {} },
      new AbortController().signal,
    );
    const originalPdf = await Bun.file(join(workspace, DECK_PDF)).bytes();
    await writeFile(join(workspace, DECK_PDF), "%PDF-1.4\ntampered", "utf8");
    const tamperedPdfRes = await runner.run(
      { id: "f2c", name: "file_package", arguments: {} },
      new AbortController().signal,
    );
    expect(tamperedPdfRes.isError).toBe(true);
    expect(tamperedPdfRes.content).toContain(".builder/deck.pdf changed");
    await writeFile(join(workspace, DECK_PDF), originalPdf);

    await runner.run(
      { id: "w2", name: "write_deck", arguments: { deck: passingDeck } },
      new AbortController().signal,
    );
    const invalidated = await runner.run(
      { id: "f-invalidated", name: "file_package", arguments: {} },
      new AbortController().signal,
    );
    expect(invalidated.isError).toBe(true);
    expect(invalidated.content).toBe(
      "deck_check_failed: check_deck has not run on the current deck yet",
    );
    expect(posted).toHaveLength(0);

    // Re-check and verify file_package refuses overriding sealed audience or sources.
    await runner.run(
      { id: "c2", name: "check_deck", arguments: {} },
      new AbortController().signal,
    );
    const mismatchedAudience = await runner.run(
      {
        id: "f2d",
        name: "file_package",
        arguments: { audience: "investor" },
      },
      new AbortController().signal,
    );
    expect(mismatchedAudience.isError).toBe(true);
    expect(mismatchedAudience.content).toStartWith(
      "invalid_package_assignment:",
    );
    const filed = await runner.run(
      { id: "f3", name: "file_package", arguments: {} },
      new AbortController().signal,
    );
    expect(filed.isError).toBeUndefined();
    expect(posted).toHaveLength(1);
    const body = PostedPackage.assert(posted[0]?.body);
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
  const [packageTools] = tools({ role: "presenter" });
  if (packageTools === undefined) throw new Error("package_tools_missing");
  const runner = packageTools({ toolCwd: workspace } as never);
  const checkDeck = () =>
    runner.run(
      { id: "c", name: "check_deck", arguments: {} },
      new AbortController().signal,
    );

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
  const [packageTools] = tools({ role: "presenter" });
  if (packageTools === undefined) throw new Error("package_tools_missing");
  const runner = packageTools({ toolCwd: workspace } as never);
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
    const checking = runner.run(
      { id: "c", name: "check_deck", arguments: {} },
      new AbortController().signal,
    );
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
