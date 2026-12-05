import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { unzip, zip } from "@corbits/zip";
import type { TenantEnv } from "@intx/hub-api";
import { base64Encode } from "@intx/types";
import type { RuntimeCapabilities } from "@intx/types/runtime-capabilities";
import type { ApprovalPackageBundle } from "@corbits-builder/schemas/artifact";
import { ProjectError } from "../projects/errors.ts";
import {
  assembleApprovalPackage,
  EXCLUDED_PACKAGE_SOURCE_KINDS,
  scanApprovalPackageForSecrets,
  stripApprovalPackageBinaries,
  validateApprovalPackage,
  type PackageDocument,
} from "./approval-package.ts";
import { mountArtifactRoutes } from "./routes.ts";
import type { createArtifactService } from "./service.ts";
import { createReadArtifactTools } from "./tools.ts";
const BRIEF_ID = "11111111-1111-4111-8111-111111111111";
const BRIEF_SHA = "a".repeat(64);
const REQUIREMENTS_ID = "22222222-2222-4222-8222-222222222222";
const REQUIREMENTS_SHA = "b".repeat(64);
const PACKAGE_SHA = "c".repeat(64);
const PPTX_BYTES = new TextEncoder().encode("fake-pptx-binary");
const PDF_BYTES = new TextEncoder().encode("fake-pdf-binary-data");
const SUMMARY_MARKDOWN = "# Executive Summary\n\nReady for build.";
const BRIEF_MARKDOWN = "# Problem Brief\n\nPinned scope.";
const REQUIREMENTS_MARKDOWN = "# Requirements\n\nPinned requirements.";

function validBundle(
  overrides: Partial<ApprovalPackageBundle> = {},
): ApprovalPackageBundle {
  return {
    manifest: {
      audience: "Product steering committee",
      decisionNeeded: "Approve scope and architecture for version 1",
      tone: "Executive concise",
      length: "5 slides",
      sources: [
        {
          artifactId: BRIEF_ID,
          kind: "problem_brief",
          title: "Problem Brief",
          version: 2,
          sha256: BRIEF_SHA,
        },
        {
          artifactId: REQUIREMENTS_ID,
          kind: "product_requirements",
          title: "Product Requirements",
          version: 1,
          sha256: REQUIREMENTS_SHA,
        },
      ],
    },
    deck: {
      theme: {
        colors: {
          primary: "#6D28D9",
          secondary: "#0EA5E9",
          accent: "#F59E0B",
          background: "#FFFFFF",
          text: "#1B1B1F",
          muted: "#6B7280",
        },
        fonts: { heading: "Georgia", body: "Inter" },
      },
      slides: [
        {
          layout: "title",
          title: "Weather Forecast Hub",
          subtitle: "Approval Package",
          notes: "Walk through key decisions.",
        },
      ],
    },
    pptxBase64: base64Encode(PPTX_BYTES),
    pdfBase64: base64Encode(PDF_BYTES),
    documents: {
      "executive-summary.md": SUMMARY_MARKDOWN,
    },
    ...overrides,
  };
}

function createFixtureStore() {
  const stored = new Map([
    [`${BRIEF_ID}@2`, { kind: "problem_brief", version: 2, sha256: BRIEF_SHA }],
    [
      `${REQUIREMENTS_ID}@1`,
      {
        kind: "product_requirements",
        version: 1,
        sha256: REQUIREMENTS_SHA,
      },
    ],
  ]);
  const readSource = async (artifactId: string, version: number) =>
    stored.get(`${artifactId}@${String(version)}`);
  return { stored, readSource };
}

function createRouteHarness() {
  const { readSource } = createFixtureStore();
  const filed: { kind: string; title: string; content: string }[] = [];
  const app = new Hono<TenantEnv>();
  app.onError((error, c) => {
    if (error instanceof ProjectError)
      return c.json({ code: error.code, ...error.details }, error.status);
    throw error;
  });
  app.use("*", async (c, next) => {
    c.set("tenant", { id: "tenant-1" } as TenantEnv["Variables"]["tenant"]);
    c.set("principal", {
      id: "principal-1",
    } as TenantEnv["Variables"]["principal"]);
    await next();
  });
  const service = {
    write: async (
      _actor: unknown,
      _projectId: string,
      raw: { kind: string; title: string; content: string },
    ) => {
      if (raw.kind === "approval_package") {
        await validateApprovalPackage(raw.content, readSource);
      }
      filed.push(raw);
      return {
        artifact: {
          artifactId: "33333333-3333-4333-8333-333333333333",
          kind: raw.kind,
          version: filed.length,
          sha256: "c".repeat(64),
        },
      };
    },
    packageZip: async (
      _actor: unknown,
      _projectId: string,
      version: number,
      reviewer?: { name?: string; persona?: string },
    ) => {
      if (version !== 1) {
        throw new ProjectError(404, "package_not_found", { version });
      }
      const recipient =
        reviewer?.name !== undefined && reviewer.name.trim() !== ""
          ? {
              name: reviewer.name.trim(),
              persona: reviewer.persona?.trim() ?? "",
            }
          : undefined;
      const { filename, entries } = assembleApprovalPackage(
        {
          projectTitle: "Acme Portal",
          title: "Executive Approval Package",
          version: 1,
          sha256: PACKAGE_SHA,
          content: JSON.stringify(validBundle()),
          projectDocuments: [
            {
              kind: "problem_brief",
              title: "Problem Brief",
              version: 2,
              sha256: BRIEF_SHA,
              content: BRIEF_MARKDOWN,
            },
            {
              kind: "product_requirements",
              title: "Product Requirements",
              version: 1,
              sha256: REQUIREMENTS_SHA,
              content: REQUIREMENTS_MARKDOWN,
            },
          ],
        },
        recipient,
      );
      return { filename, archive: await zip(entries) };
    },
  } as unknown as ReturnType<typeof createArtifactService>;
  mountArtifactRoutes(app, service, {
    answer: async () => {},
  });
  return { app, filed };
}

function assemblyInput(
  bundle: ApprovalPackageBundle,
  projectDocuments: PackageDocument[],
) {
  return {
    projectTitle: "Acme Portal",
    title: "Executive Approval Package",
    version: 3,
    sha256: PACKAGE_SHA,
    content: JSON.stringify(bundle),
    projectDocuments,
  };
}

function pinnedSource(kind: string, sha256: string) {
  return { artifactId: `art_${kind}`, kind, title: kind, version: 1, sha256 };
}

function pinnedDocument(
  kind: string,
  sha256: string,
  content: string,
): PackageDocument {
  return { kind, title: kind, version: 1, sha256, content };
}

function bundleWithSources(
  sources: ApprovalPackageBundle["manifest"]["sources"],
  documents: Record<string, string>,
): ApprovalPackageBundle {
  const bundle = validBundle({ documents });
  bundle.manifest.sources = sources;
  return bundle;
}

describe("approval package validation and secret scanning", () => {
  test("files a valid approval_package with matching source version and sha256 cleanly", async () => {
    const { app, filed } = createRouteHarness();
    const bundle = validBundle();
    const response = await app.request("/project-1/artifacts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "approval_package",
        title: "Q4 Approval Package",
        content: JSON.stringify(bundle),
      }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      artifact: { kind: string; version: number };
    };
    expect(body.artifact.kind).toBe("approval_package");
    expect(body.artifact.version).toBe(1);
    expect(filed).toHaveLength(1);
  });

  test("refuses stale or mismatched source versions and hashes with invalid_package_source", async () => {
    const { readSource } = createFixtureStore();
    const wrongHash = validBundle({
      manifest: {
        ...validBundle().manifest,
        sources: [
          {
            artifactId: BRIEF_ID,
            kind: "problem_brief",
            title: "Problem Brief",
            version: 2,
            sha256: "f".repeat(64),
          },
        ],
      },
    });
    await expect(
      validateApprovalPackage(wrongHash, readSource),
    ).rejects.toMatchObject({
      status: 422,
      code: "invalid_package_source",
    });

    const wrongVersion = validBundle({
      manifest: {
        ...validBundle().manifest,
        sources: [
          {
            artifactId: BRIEF_ID,
            kind: "problem_brief",
            title: "Problem Brief",
            version: 99,
            sha256: BRIEF_SHA,
          },
        ],
      },
    });
    await expect(
      validateApprovalPackage(wrongVersion, readSource),
    ).rejects.toMatchObject({
      status: 422,
      code: "invalid_package_source",
    });
  });

  test("fails closed with package_contains_secret naming the file and never leaking the secret value", async () => {
    const { app } = createRouteHarness();
    const secretKey = "sk-ant-api03-secretvalue1234567890abcdef";
    const awsKey = "AKIAIOSFODNN7EXAMPLE";
    const privateKey = "-----BEGIN RSA PRIVATE KEY-----";

    const withDeckSecret = validBundle({
      deck: {
        slides: [
          {
            layout: "title",
            title: `Leaked key ${secretKey}`,
          },
        ],
      },
      documents: {
        "appendix.md": `Backup key ${awsKey} and ${privateKey}`,
      },
    });

    let caught: ProjectError | undefined;
    try {
      scanApprovalPackageForSecrets(withDeckSecret);
    } catch (error) {
      if (error instanceof ProjectError) caught = error;
      else throw error;
    }
    expect(caught).toBeDefined();
    expect(caught?.status).toBe(422);
    expect(caught?.code).toBe("package_contains_secret");
    expect(caught?.issues).toEqual([
      { path: "deck", message: "api_key" },
      { path: "documents/appendix.md", message: "api_key" },
      { path: "documents/appendix.md", message: "private_key" },
    ]);
    expect(JSON.stringify(caught)).not.toContain(secretKey);
    expect(JSON.stringify(caught)).not.toContain(awsKey);
    expect(JSON.stringify(caught)).not.toContain(privateKey);

    const response = await app.request("/project-1/artifacts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "approval_package",
        title: "Package with secret",
        content: JSON.stringify(withDeckSecret),
      }),
    });
    expect(response.status).toBe(422);
    const text = await response.text();
    expect(text).not.toContain(secretKey);
    expect(text).not.toContain(awsKey);
    expect(text).not.toContain(privateKey);
    const parsed = JSON.parse(text) as {
      code: string;
      issues: { path: string; message: string }[];
    };
    expect(parsed.code).toBe("package_contains_secret");
    expect(parsed.issues).toEqual([
      { path: "deck", message: "api_key" },
      { path: "documents/appendix.md", message: "api_key" },
      { path: "documents/appendix.md", message: "private_key" },
    ]);
  });

  test("refuses kind: app or approval_package sources and live-app URLs or demoLogin blocks", async () => {
    const { readSource } = createFixtureStore();
    expect(EXCLUDED_PACKAGE_SOURCE_KINDS.has("app")).toBe(true);
    expect(EXCLUDED_PACKAGE_SOURCE_KINDS.has("approval_package")).toBe(true);

    for (const excludedKind of ["app", "approval_package"]) {
      const withExcludedSource = validBundle({
        manifest: {
          ...validBundle().manifest,
          sources: [
            {
              artifactId: BRIEF_ID,
              kind: excludedKind,
              title: "Excluded",
              version: 1,
              sha256: BRIEF_SHA,
            },
          ],
        },
      });
      await expect(
        validateApprovalPackage(withExcludedSource, readSource),
      ).rejects.toMatchObject({
        status: 422,
        code: "excluded_package_source_kind",
        issues: [{ path: "manifest.sources", message: excludedKind }],
      });
    }

    for (const [forbiddenText, expectedLabel] of [
      ["Connect at http://localhost:3000/app", "live_app_url"],
      ["Internal preview http://127.0.0.1:4173", "live_app_url"],
      ['{"demoLogin":{"email":"admin@example.com"}}', "demo_login"],
    ] as const) {
      const withLiveApp = validBundle({
        documents: { "notes.md": forbiddenText },
      });
      await expect(
        validateApprovalPackage(withLiveApp, readSource),
      ).rejects.toMatchObject({
        status: 422,
        code: "package_contains_secret",
        issues: [{ path: "documents/notes.md", message: expectedLabel }],
      });
    }
  });

  test("read_artifact strips pptxBase64 and pdfBase64 from approval_package content for agents", async () => {
    const bundle = validBundle({
      pptxBase64: Buffer.alloc(12_000, 0x41).toString("base64"),
      pdfBase64: Buffer.alloc(15_000, 0x42).toString("base64"),
    });
    const stripped = JSON.parse(
      stripApprovalPackageBinaries(JSON.stringify(bundle)),
    ) as Record<string, unknown>;
    expect(stripped["pptxBase64"]).toBeUndefined();
    expect(stripped["pdfBase64"]).toBeUndefined();
    expect(stripped["pptxBytes"]).toBe(12_000);
    expect(stripped["pdfBytes"]).toBe(15_000);
    expect(stripped["manifest"]).toEqual(bundle.manifest);

    const fetch = async (path: string) => {
      if (path === "/api/workflow-project-scope") {
        const deployment = {
          source: {
            kind: "asset" as const,
            assetId: "asset-1",
            package: { format: "tarball" as const },
          },
          entry: "dist/index.js",
          pin: "@corbits-builder/writer@0.1.0",
          sourceOfferingIds: ["offering-1"],
          defaultSourceOfferingId: "offering-1",
        };
        return Response.json({
          tenantId: "tenant-1",
          projectId: "project-1",
          domain: "example.invalid",
          role: "coordinator",
          workflows: {
            "writer-product-requirements": deployment,
            "writer-build-plan": deployment,
            "writer-document": deployment,
            reviewer: deployment,
            coder: deployment,
            designer: deployment,
          },
          openNetwork: false,
          firstBuild: false,
          toolchains: { paths: [], dataDir: "/unused" },
          build: {
            assetDirectory: "/tmp/assets",
            browserCli: "/tmp/browser",
            childPath: "/tmp/child.js",
            dependencyRoots: ["/tmp/deps"],
            ripgrepPath: "/usr/bin/rg",
            runtimeVersion: "1.0.0",
          },
        });
      }
      if (path.endsWith("/artifacts/approval_package")) {
        return Response.json({
          artifactId: "33333333-3333-4333-8333-333333333333",
          kind: "approval_package",
          title: "Approval Package",
          version: 1,
          sha256: "c".repeat(64),
          filedAt: new Date(0).toISOString(),
          content: JSON.stringify(bundle),
        });
      }
      return Response.json({ code: "not_found" }, { status: 404 });
    };
    const capabilities = {
      resolve: () => ({
        resolve: async () => ({ kind: "http", fetch }),
      }),
    } as unknown as RuntimeCapabilities;
    const tool = createReadArtifactTools()({ capabilities } as never);
    const result = await tool.run(
      {
        id: "call-1",
        name: "read_artifact",
        arguments: { kind: "approval_package" },
      },
      new AbortController().signal,
    );
    expect(result.isError).toBeUndefined();
    const contentText = String(result.content);
    expect(contentText.length).toBeLessThan(10_000);
    expect(contentText).not.toContain(bundle.pptxBase64);
    expect(contentText).not.toContain(bundle.pdfBase64);
    const parsedToolOutput = JSON.parse(contentText) as {
      content: string;
    };
    const inner = JSON.parse(parsedToolOutput.content) as {
      pptxBytes: number;
      pdfBytes: number;
    };
    expect(inner.pptxBytes).toBe(12_000);
    expect(inner.pdfBytes).toBe(15_000);
  });
});

describe("approval package assembly", () => {
  test("assembles the readme, manifest, decoded decks and pinned documents in a fixed order", () => {
    const bundle = validBundle({
      pdfBase64: `data:application/pdf;base64,${Buffer.from(PDF_BYTES).toString("base64")}`,
    });
    const contents = assembleApprovalPackage(
      assemblyInput(bundle, [
        {
          kind: "problem_brief",
          title: "Problem Brief",
          version: 3,
          sha256: "9".repeat(64),
          content: "# Problem Brief\n\nLater unpinned revision.",
        },
        {
          kind: "problem_brief",
          title: "Problem Brief",
          version: 2,
          sha256: BRIEF_SHA,
          content: BRIEF_MARKDOWN,
        },
        {
          kind: "product_requirements",
          title: "Product Requirements",
          version: 1,
          sha256: REQUIREMENTS_SHA,
          content: REQUIREMENTS_MARKDOWN,
        },
      ]),
    );

    expect(contents).toEqual({
      filename: "Acme-Portal-package-v3.zip",
      entries: [
        {
          path: "README.md",
          data: expect.any(String),
        },
        {
          path: "manifest.json",
          data: JSON.stringify(
            {
              version: 3,
              sha256: PACKAGE_SHA,
              audience: bundle.manifest.audience,
              decisionNeeded: bundle.manifest.decisionNeeded,
              tone: bundle.manifest.tone,
              length: bundle.manifest.length,
              sources: bundle.manifest.sources,
            },
            null,
            2,
          ),
        },
        { path: "deck.pptx", data: PPTX_BYTES },
        { path: "deck.pdf", data: PDF_BYTES },
        { path: "documents/executive-summary.md", data: SUMMARY_MARKDOWN },
        { path: "documents/problem_brief.md", data: BRIEF_MARKDOWN },
        {
          path: "documents/product_requirements.md",
          data: REQUIREMENTS_MARKDOWN,
        },
      ],
    });
  });

  test("names the reviewer in the filename, readme and manifest, and keeps the default filename for a blank reviewer name", () => {
    const bundle = validBundle();
    const input = assemblyInput(bundle, []);
    const reviewer = { name: "Dana Chen", persona: "CEO" };
    const contents = assembleApprovalPackage(input, reviewer);

    expect(contents.filename).toBe(
      "acme-portal-approval-package-for-dana-chen-ceo.zip",
    );
    const readme = contents.entries[0];
    expect(readme?.path).toBe("README.md");
    expect(typeof readme?.data).toBe("string");
    const readmeText = String(readme?.data);
    expect(readmeText).toContain("Acme Portal");
    expect(readmeText).toContain("Executive Approval Package");
    expect(readmeText).toContain(reviewer.name);
    expect(readmeText).toContain("documents/executive-summary.md");
    expect(readmeText).toContain(bundle.manifest.decisionNeeded);
    expect(contents.entries[1]).toEqual({
      path: "manifest.json",
      data: JSON.stringify(
        {
          version: 3,
          sha256: PACKAGE_SHA,
          reviewer,
          audience: bundle.manifest.audience,
          decisionNeeded: bundle.manifest.decisionNeeded,
          tone: bundle.manifest.tone,
          length: bundle.manifest.length,
          sources: bundle.manifest.sources,
        },
        null,
        2,
      ),
    });
    expect(
      assembleApprovalPackage(input, { name: "  ", persona: "CEO" }).filename,
    ).toBe("Acme-Portal-package-v3.zip");
  });

  test("carries only DESIGN.md of a design document and leaves other JSON documents whole", () => {
    const designMarkdown = "# Design Plan\n\nClean grid.";
    const optionMarkdown = "# Option A\n\nWarm palette.";
    const guideMarkdown = "# Brand Guide\n\nFiled as a design bundle.";
    const designDraft = JSON.stringify({
      files: { "DESIGN.md": designMarkdown },
    });
    const optionDraft = JSON.stringify({
      files: { "DESIGN.md": optionMarkdown },
    });
    const guideBundle = JSON.stringify({
      files: {
        "DESIGN.md": guideMarkdown,
        "designs/index.html": "<!doctype html>",
      },
    });
    const briefJson = JSON.stringify({
      files: { "DESIGN.md": BRIEF_MARKDOWN },
    });
    const contents = assembleApprovalPackage(
      assemblyInput(
        bundleWithSources(
          [
            pinnedSource("design", "1".repeat(64)),
            pinnedSource("design_option", "2".repeat(64)),
            pinnedSource("brand_guide", "3".repeat(64)),
            pinnedSource("problem_brief", "4".repeat(64)),
          ],
          {},
        ),
        [
          pinnedDocument("design", "1".repeat(64), designDraft),
          pinnedDocument("design_option", "2".repeat(64), optionDraft),
          pinnedDocument("brand_guide", "3".repeat(64), guideBundle),
          pinnedDocument("problem_brief", "4".repeat(64), briefJson),
        ],
      ),
    );

    expect(contents.entries.slice(4)).toEqual([
      { path: "documents/brand_guide.md", data: guideMarkdown },
      { path: "documents/design_option.md", data: optionMarkdown },
      { path: "documents/design.md", data: designMarkdown },
      { path: "documents/problem_brief.md", data: briefJson },
    ]);
  });

  test("leaves out documents whose path climbs out of the package and every app or approval_package document", () => {
    const notesMarkdown = "# Notes\n\nKept.";
    const contents = assembleApprovalPackage(
      assemblyInput(
        bundleWithSources(
          [
            pinnedSource("problem_brief", "1".repeat(64)),
            pinnedSource("app", "2".repeat(64)),
            pinnedSource("approval_package", "3".repeat(64)),
            pinnedSource("../secrets", "4".repeat(64)),
          ],
          {
            "../escape": SUMMARY_MARKDOWN,
            "nested/../../escape": SUMMARY_MARKDOWN,
            "nested\\escape": SUMMARY_MARKDOWN,
            app: SUMMARY_MARKDOWN,
            notes: notesMarkdown,
            "documents/kept.md": SUMMARY_MARKDOWN,
          },
        ),
        [
          pinnedDocument("problem_brief", "1".repeat(64), BRIEF_MARKDOWN),
          pinnedDocument("app", "2".repeat(64), SUMMARY_MARKDOWN),
          pinnedDocument("approval_package", "3".repeat(64), SUMMARY_MARKDOWN),
          pinnedDocument("../secrets", "4".repeat(64), SUMMARY_MARKDOWN),
        ],
      ),
    );

    expect(contents.entries.slice(4)).toEqual([
      { path: "documents/kept.md", data: SUMMARY_MARKDOWN },
      { path: "documents/notes.md", data: notesMarkdown },
      { path: "documents/problem_brief.md", data: BRIEF_MARKDOWN },
    ]);
  });

  test("refuses content that is not an approval package bundle with invalid_approval_package", () => {
    const input = assemblyInput(validBundle(), []);
    input.content = JSON.stringify({ manifest: {} });

    expect(() => assembleApprovalPackage(input)).toThrow(
      expect.objectContaining({
        status: 400,
        code: "invalid_approval_package",
      }),
    );
  });

  test("GET /:projectId/packages/:version/zip serves a deterministic zip and personalizes from reviewerName and persona", async () => {
    const { app } = createRouteHarness();

    const res1 = await app.request("/project-1/packages/1/zip");
    expect(res1.status).toBe(200);
    expect(res1.headers.get("content-type")).toBe("application/zip");
    expect(res1.headers.get("content-disposition")).toContain(
      "Acme-Portal-package-v1.zip",
    );
    const bytes1 = new Uint8Array(await res1.arrayBuffer());
    const res2 = await app.request("/project-1/packages/1/zip");
    expect(bytes1).toEqual(new Uint8Array(await res2.arrayBuffer()));

    const personalized = await app.request(
      "/project-1/packages/1/zip?reviewerName=Dana%20Chen&persona=CEO",
    );
    expect(personalized.status).toBe(200);
    expect(personalized.headers.get("content-disposition")).toContain(
      "acme-portal-approval-package-for-dana-chen-ceo.zip",
    );
    const unzipped = await unzip(
      new Uint8Array(await personalized.arrayBuffer()),
    );
    const entries = new Map(
      unzipped.map((entry) => [
        entry.path,
        new TextDecoder().decode(entry.data),
      ]),
    );
    const manifest = JSON.parse(entries.get("manifest.json")!) as {
      reviewer?: { name: string; persona: string };
    };
    expect(manifest.reviewer).toEqual({ name: "Dana Chen", persona: "CEO" });

    const invalid = await app.request("/project-1/packages/0/zip");
    expect(invalid.status).toBe(400);
  });
});
