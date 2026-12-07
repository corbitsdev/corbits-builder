import { expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { RuntimeCapabilities } from "@intx/types/runtime-capabilities";
import { fileDesignOption } from "../artifacts/design-tools.ts";
import { CATALOG } from "../plugins/catalog.ts";
import {
  CHECK_DESIGN_TOOL,
  createDesignSubmission,
} from "./design-submission.ts";

test("a workspace without a .builder folder still runs check-app and names the files it needs", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "sb-design-check-"));
  let runs = 0;
  const check = createDesignSubmission(
    workspace,
    async () => {
      runs += 1;
      return {
        exitCode: 1,
        output: "check failed: 1 problem\n✗ .builder/designs has no index.html",
      };
    },
    async () => {
      throw new Error("must not file a missing design");
    },
  );
  try {
    const result = await check.run(
      { id: "check", name: "check_design", arguments: {} },
      new AbortController().signal,
    );
    expect(result.isError).toBe(true);
    expect(result.detail).toEqual({ checkPassed: false, filed: false });
    expect(result.content).toBe(
      "check failed: 1 problem\n✗ .builder/designs has no index.html\n✗ invalid_design: .builder needs DESIGN.md, designs/index.html and designs/styles.css",
    );
    expect(runs).toBe(1);
  } finally {
    check.dispose();
    await rm(workspace, { recursive: true, force: true });
  }
});

const checkCall = { id: "check", name: "check_design", arguments: {} };
const receipt = {
  artifactId: "design-1",
  kind: "design_option",
  version: 1,
  sha256: "a".repeat(64),
};

async function withDesign(
  run: (workspace: string, doc: string) => Promise<void>,
) {
  const workspace = await mkdtemp(join(tmpdir(), "sb-design-submit-"));
  const files = CATALOG.design!.themes.get("modern-sleek")!;
  try {
    for (const [path, content] of Object.entries(files)) {
      const target = join(workspace, ".builder", path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
    }
    await run(workspace, files["DESIGN.md"]!);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

test("one check lists check-app's problems and an invalid DESIGN.md together", async () => {
  await withDesign(async (workspace, doc) => {
    await writeFile(
      join(workspace, ".builder", "DESIGN.md"),
      `${doc}\n<App name> goes here.\n`,
    );
    const submission = createDesignSubmission(
      workspace,
      async () => ({
        exitCode: 1,
        output: "check failed: 1 problem\n✗ /#/home overflows at 390 px",
      }),
      async () => ({ artifact: receipt }),
    );
    const result = await submission.run(
      checkCall,
      new AbortController().signal,
    );
    expect(result.isError).toBe(true);
    expect(result.detail).toEqual({ checkPassed: false, filed: false });
    expect(result.content).toBe(
      "check failed: 1 problem\n✗ /#/home overflows at 390 px\n✗ invalid_design: DESIGN.md still has 1 template placeholder(s): <App name>",
    );
    submission.dispose();
  });
});

test("a design without designs/index.html names the files it needs", async () => {
  await withDesign(async (workspace) => {
    await rm(join(workspace, ".builder", "designs", "index.html"));
    const submission = createDesignSubmission(
      workspace,
      async () => ({
        exitCode: 1,
        output: "check failed: 1 problem\n✗ .builder/designs has no index.html",
      }),
      async () => ({ artifact: receipt }),
    );
    const result = await submission.run(
      checkCall,
      new AbortController().signal,
    );
    expect(result.content).toBe(
      "check failed: 1 problem\n✗ .builder/designs has no index.html\n✗ invalid_design: .builder needs DESIGN.md, designs/index.html and designs/styles.css",
    );
    submission.dispose();
  });
});

test("check-app that cannot start still reports an invalid DESIGN.md", async () => {
  await withDesign(async (workspace, doc) => {
    await writeFile(
      join(workspace, ".builder", "DESIGN.md"),
      `${doc}\n<App name> goes here.\n`,
    );
    const submission = createDesignSubmission(
      workspace,
      async () => {
        throw new Error("spawn check-app ENOENT");
      },
      async () => ({ artifact: receipt }),
    );
    const result = await submission.run(
      checkCall,
      new AbortController().signal,
    );
    expect(result.isError).toBe(true);
    expect(result.detail).toEqual({ checkPassed: false, filed: false });
    expect(result.content).toBe(
      "check-app did not run: spawn check-app ENOENT\n✗ invalid_design: DESIGN.md still has 1 template placeholder(s): <App name>",
    );
    submission.dispose();
  });
});

test("a failed submission retries, while unchanged files reuse the receipt", async () => {
  await withDesign(async (workspace, doc) => {
    let checks = 0;
    let posts = 0;
    const submission = createDesignSubmission(
      workspace,
      async () => {
        checks += 1;
        return { exitCode: 0, output: "check passed\n✓ /#/home at 390 px" };
      },
      async () => {
        posts += 1;
        if (posts === 1) throw new Error("temporary filing failure");
        return { artifact: receipt };
      },
    );
    const signal = new AbortController().signal;
    const unfiled = await submission.run(checkCall, signal);
    expect(unfiled.isError).toBeUndefined();
    expect(unfiled.detail).toEqual({ checkPassed: false, filed: false });
    expect(unfiled.content).toBe(
      "check failed: temporary filing failure\n✓ /#/home at 390 px\n✗ temporary filing failure",
    );
    expect((await submission.run(checkCall, signal)).detail).toEqual({
      checkPassed: true,
      filed: true,
    });
    expect((await submission.run(checkCall, signal)).content).toContain(
      JSON.stringify(receipt),
    );
    expect(checks).toBe(2);
    expect(posts).toBe(2);
    const body = doc.replace(/^---\n[\s\S]*?\n---\n+/, "");
    await writeFile(
      join(workspace, ".builder", "DESIGN.md"),
      `---\nignored: true\n---\n\n${body}`,
    );
    expect((await submission.run(checkCall, signal)).detail).toEqual({
      checkPassed: true,
      filed: true,
    });
    expect(checks).toBe(3);
    expect(posts).toBe(3);
    submission.dispose();
  });
});

test("a file changed during checking is not filed, including files outside designs", async () => {
  await withDesign(async (workspace) => {
    let checks = 0;
    let posts = 0;
    const submission = createDesignSubmission(
      workspace,
      async () => {
        checks += 1;
        if (checks === 1)
          await writeFile(join(workspace, ".builder", "notes.txt"), "changed");
        return { exitCode: 0, output: "check passed" };
      },
      async () => {
        posts += 1;
        return { artifact: receipt };
      },
    );
    const signal = new AbortController().signal;
    const stale = await submission.run(checkCall, signal);
    expect(stale.isError).toBeUndefined();
    expect(stale.detail).toEqual({ checkPassed: false, filed: false });
    expect(stale.content).toContain("changed during checking");
    expect(posts).toBe(0);
    expect((await submission.run(checkCall, signal)).detail).toEqual({
      checkPassed: true,
      filed: true,
    });
    expect(posts).toBe(1);
    submission.dispose();
  });
});

test("an option the hub chose as the design itself says so in the check detail", async () => {
  await withDesign(async (workspace) => {
    const submission = createDesignSubmission(
      workspace,
      async () => ({ exitCode: 0, output: "check passed" }),
      async () => ({ artifact: receipt, designChosen: true }),
    );
    expect(
      (await submission.run(checkCall, new AbortController().signal)).detail,
    ).toEqual({ checkPassed: true, filed: true, designChosen: true });
    submission.dispose();
  });
});

test("an overlapping check is refused; cancellation prevents filing and releases the check for retry", async () => {
  await withDesign(async (workspace) => {
    const entered = Promise.withResolvers<AbortSignal>();
    const release = Promise.withResolvers<void>();
    let checks = 0;
    let posts = 0;
    const submission = createDesignSubmission(
      workspace,
      async (signal) => {
        checks += 1;
        entered.resolve(signal);
        await release.promise;
        return { exitCode: 0, output: "check passed" };
      },
      async () => {
        posts += 1;
        return { artifact: receipt };
      },
    );
    const caller = new AbortController();
    const call = submission.run(checkCall, caller.signal);
    const operationSignal = await entered.promise;
    const duplicate = await submission.run(checkCall, caller.signal);
    expect(duplicate.detail).toBeUndefined();
    expect(duplicate.content).toContain("already running");
    expect(checks).toBe(1);
    expect(operationSignal.aborted).toBe(false);

    caller.abort(new Error("cancelled caller"));
    expect(operationSignal.aborted).toBe(true);
    release.resolve();
    await expect(call).rejects.toThrow("cancelled caller");
    expect(posts).toBe(0);
    expect(
      (await submission.run(checkCall, new AbortController().signal)).detail,
    ).toEqual({ checkPassed: true, filed: true });
    expect(checks).toBe(2);
    expect(posts).toBe(1);
    submission.dispose();
  });
});

test("check_design validates DESIGN.md and .dark in styles.css and auto-files the design option on pass", async () => {
  const starter = CATALOG.design!.starter;
  const modernSleek = CATALOG.design!.themes.get("modern-sleek")!;
  const workspace = await realpath(
    await mkdtemp(join(tmpdir(), "sb-design-autocheck-")),
  );
  try {
    for (const [path, text] of Object.entries(starter)) {
      const target = join(workspace, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text);
    }
    const deployment = {
      source: {
        kind: "asset" as const,
        assetId: "asset",
        package: { format: "tarball" as const },
      },
      entry: "entry",
      pin: "@corbits-builder/designer@1.0.0",
      sourceOfferingIds: ["offering"],
      defaultSourceOfferingId: "offering",
    };
    let postCount = 0;
    const fetch = async (path: string, init: RequestInit) => {
      if (path === "/api/workflow-project-scope")
        return Response.json({
          tenantId: "tenant",
          projectId: "project",
          domain: "example.invalid",
          role: "designer",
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
            assetDirectory: "/assets",
            browserCli: "/browser",
            childPath: "/child",
            dependencyRoots: ["/deps"],
            ripgrepPath: "/rg",
            runtimeVersion: "1.0.0",
          },
        });
      if (path === "/api/tenants/tenant/projects/project/artifacts") {
        postCount += 1;
        const body = JSON.parse(String(init.body)) as { title: string };
        return Response.json({
          artifact: {
            artifactId: "design-1",
            kind: "design_option",
            title: body.title,
            version: postCount,
            sha256: "a".repeat(64),
          },
        });
      }
      return Response.json({ code: "unexpected_route" }, { status: 404 });
    };
    const capabilities = {
      resolve: () => ({ resolve: async () => ({ kind: "http", fetch }) }),
    } as unknown as RuntimeCapabilities;
    const tools = createDesignSubmission(
      workspace,
      async () => ({ exitCode: 0, output: "check passed: opened all screens" }),
      (submission, signal) =>
        fileDesignOption(capabilities, "designer", submission, signal),
    );
    const signal = new AbortController().signal;

    // 1. DESIGN.md with template placeholders fails check_design even when check-app exits 0.
    await writeFile(
      join(workspace, ".builder", "DESIGN.md"),
      "# <App name>\n\nPlaceholder notes.\n",
    );
    const placeholderCheck = await tools.run(
      { id: "check", name: CHECK_DESIGN_TOOL, arguments: {} },
      signal,
    );
    expect(placeholderCheck.isError).toBe(true);
    expect(placeholderCheck.detail).toMatchObject({ checkPassed: false });
    expect(placeholderCheck.content).toContain(
      "check failed: invalid_design: DESIGN.md still has",
    );
    expect(postCount).toBe(0);

    // 2. Valid DESIGN.md but styles.css missing .dark fails check_design with the exact token error.
    await writeFile(
      join(workspace, ".builder", "DESIGN.md"),
      modernSleek["DESIGN.md"]!,
    );
    const stylesWithoutDark = modernSleek["designs/styles.css"]!.replace(
      /\.dark\s*\{[^}]*\}/,
      "",
    );
    await writeFile(
      join(workspace, ".builder", "designs", "styles.css"),
      stylesWithoutDark,
    );
    const missingDarkCheck = await tools.run(
      { id: "check", name: CHECK_DESIGN_TOOL, arguments: {} },
      signal,
    );
    expect(missingDarkCheck.detail).toMatchObject({ checkPassed: false });
    expect(missingDarkCheck.content).toContain(
      "check failed: invalid_design: styles.css has no .dark rule",
    );
    expect(postCount).toBe(0);

    // 3. Restoring valid styles.css makes check_design pass AND auto-file the design option.
    await writeFile(
      join(workspace, ".builder", "designs", "styles.css"),
      modernSleek["designs/styles.css"]!,
    );
    const passedCheck = await tools.run(
      { id: "check", name: CHECK_DESIGN_TOOL, arguments: {} },
      signal,
    );
    expect(passedCheck.isError).toBeUndefined();
    expect(passedCheck.detail).toMatchObject({ checkPassed: true });
    expect(passedCheck.content).toContain("check passed:");
    expect(passedCheck.content).toContain("Filed design_option:");
    expect(postCount).toBe(1);

    // 4. Calling check_design on the same unchanged files reuses the filed receipt without a second POST.
    const filedResult = await tools.run(
      { id: "call-file", name: "check_design", arguments: {} },
      signal,
    );
    expect(filedResult.isError).toBeUndefined();
    expect(postCount).toBe(1);
    expect(filedResult).toEqual({
      callId: "call-file",
      content: passedCheck.content,
      detail: passedCheck.detail,
    });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("previews desktop and phone screenshots before filing, and re-previews after edits", async () => {
  await withDesign(async (workspace, doc) => {
    const png = Buffer.from("89504e470d0a1a0a", "hex");
    let posts = 0;
    const submission = createDesignSubmission(
      workspace,
      async () => {
        await writeFile(
          join(workspace, ".builder", ".preview-desktop.png"),
          png,
        );
        await writeFile(join(workspace, ".builder", ".preview-phone.png"), png);
        return { exitCode: 0, output: "check passed: opened 1 screen" };
      },
      async () => {
        posts += 1;
        return { artifact: { ...receipt, version: posts } };
      },
    );
    const signal = new AbortController().signal;

    // 1. First passing check returns desktop + phone screenshots without filing.
    const first = await submission.run(checkCall, signal);
    expect(first.detail).toEqual({ checkPassed: true, filed: false });
    expect(Array.isArray(first.content)).toBe(true);
    expect(posts).toBe(0);

    // 2. Editing a file invalidates the preview hash so the revised design is previewed before filing.
    await writeFile(
      join(workspace, ".builder", "DESIGN.md"),
      `${doc}\nUpdated spacing note.\n`,
    );
    const afterEdit = await submission.run(checkCall, signal);
    expect(afterEdit.detail).toEqual({ checkPassed: true, filed: false });
    expect(Array.isArray(afterEdit.content)).toBe(true);
    expect(posts).toBe(0);

    // 3. Second check on unchanged files files the design option.
    const filed = await submission.run(checkCall, signal);
    expect(filed.detail).toEqual({ checkPassed: true, filed: true });
    expect(filed.content).toContain("Filed design_option:");
    expect(posts).toBe(1);
    submission.dispose();
  });
});

test("files directly with text output when previewImages is disabled for non-vision providers", async () => {
  await withDesign(async (workspace) => {
    const png = Buffer.from("89504e470d0a1a0a", "hex");
    let posts = 0;
    const submission = createDesignSubmission(
      workspace,
      async () => {
        await writeFile(
          join(workspace, ".builder", ".preview-desktop.png"),
          png,
        );
        return { exitCode: 0, output: "check passed: opened 1 screen" };
      },
      async () => {
        posts += 1;
        return { artifact: { ...receipt, version: posts } };
      },
      { previewImages: false },
    );
    const result = await submission.run(
      checkCall,
      new AbortController().signal,
    );
    expect(result.detail).toEqual({ checkPassed: true, filed: true });
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Filed design_option:");
    expect(posts).toBe(1);
    submission.dispose();
  });
});
