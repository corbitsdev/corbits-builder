import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type } from "arktype";
import { runCall } from "./host.ts";
import { LookCall, lookCommand, serveWorkspace, stepArgs } from "./look.ts";
import { createTarget, type Target } from "./target.ts";
import type { HostTool } from "./tools.ts";

const testWithBrowser = Bun.which("agent-browser") === null ? test.skip : test;

describe("LookCall interactive steps", () => {
  test("accepts click, fill, press, and wait steps and maps them to agent-browser args", () => {
    const parsed = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [
        { action: "click", selector: "button[data-tab='settings']" },
        {
          action: "fill",
          selector: "input[name='email']",
          value: "ada@example.com",
        },
        { action: "press", value: "Enter" },
        { action: "wait", selector: ".toast-success" },
        { action: "wait", ms: 400 },
      ],
    });

    expect(parsed instanceof type.errors).toBe(false);
    if (parsed instanceof type.errors) return;
    expect(parsed.steps).toHaveLength(5);
    expect(parsed.steps?.map(stepArgs)).toEqual([
      ["click", "button[data-tab='settings']"],
      ["fill", "input[name='email']", "ada@example.com"],
      ["press", "Enter"],
      ["wait", ".toast-success"],
      ["wait", "400"],
    ]);
  });

  test("rejects invalid actions and malformed step payloads", () => {
    const invalidAction = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [{ action: "hover", selector: "#menu" }],
    });
    expect(invalidAction instanceof type.errors).toBe(true);

    const missingClickSelector = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [{ action: "click" }],
    });
    expect(missingClickSelector instanceof type.errors).toBe(true);

    const missingFillValue = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [{ action: "fill", selector: "#email" }],
    });
    expect(missingFillValue instanceof type.errors).toBe(true);

    const missingPressValue = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [{ action: "press" }],
    });
    expect(missingPressValue instanceof type.errors).toBe(true);

    const emptyWait = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [{ action: "wait" }],
    });
    expect(emptyWait instanceof type.errors).toBe(true);

    const excessiveWait = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [{ action: "wait", ms: 90_000 }],
    });
    expect(excessiveWait instanceof type.errors).toBe(true);
  });
});

describe("isolation host CLI error steering", () => {
  const sampleTools: HostTool[] = [
    {
      name: "set_plan",
      description: "Sets the project plan.",
      inputSchema: {
        type: "object",
        properties: {
          plan: { type: "string" },
          stepIds: { type: "array", items: { type: "string" } },
          steps: { type: "array", items: { type: "object" } },
        },
      },
      run: async () => ({ content: "ok" }),
    },
    {
      name: "agents",
      description: "Starts and steers agents.",
      inputSchema: {
        type: "object",
        properties: { operation: { enum: ["list", "start"] } },
      },
      run: async () => ({ content: "ok" }),
    },
    {
      name: "discover",
      description: "Finds plugin actions and skills.",
      inputSchema: {
        type: "object",
        properties: { query: { type: "string" } },
      },
      run: async () => ({ content: "ok" }),
    },
  ];

  test("gives copy-pasteable JSON array example when --stepIds receives a comma-separated string", async () => {
    const result = await runCall(sampleTools, {
      plugin: "builder",
      argv: ["set-plan", "--stepIds", "s-1,s-2"],
      stdin: "",
      cwd: "/tmp",
    });

    expect(result.code).toBe(2);
    expect(result.err).toBe(
      `stepIds must be a JSON array, for example: --stepIds '["s-1","s-2"]'`,
    );
  });

  test("shows help instead of running the command when --help comes after a subcommand", async () => {
    const result = await runCall(sampleTools, {
      plugin: "builder",
      argv: ["agents", "start", "--help"],
      stdin: "",
      cwd: "/tmp",
    });

    expect(result.out).toContain("builder agents <operation>");
  });

  test("passes a help word on as data when it is a flag's value or follows --", async () => {
    const echo: HostTool = {
      name: "echo",
      description: "Answers with its input.",
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" }, label: { type: "string" } },
      },
      run: async (input) => ({ content: JSON.stringify(input) }),
    };
    const cases: [argv: string[], input: object][] = [
      [["--label", "-h"], { label: "-h" }],
      [["--label=--help"], { label: "--help" }],
      [["--", "--help"], { text: "--help" }],
      [["--label", "x", "--", "--json"], { label: "x", text: "--json" }],
      [["--text", "x", "--", "y"], { text: "x", label: "y" }],
    ];
    for (const [argv, input] of cases) {
      const result = await runCall([echo], {
        plugin: "builder",
        argv: ["echo", ...argv],
        stdin: "",
        cwd: "/tmp",
      });
      expect(JSON.parse(result.out ?? "null")).toEqual(input);
    }
  });

  test("lists closest valid commands for unknown subcommand like builder status", async () => {
    const result = await runCall(sampleTools, {
      plugin: "builder",
      argv: ["status"],
      stdin: "",
      cwd: "/tmp",
    });

    expect(result.code).toBe(127);
    expect(result.err).toContain('builder has no command "status".');
    expect(result.err).toContain("builder set_plan");
    expect(result.err).toContain("builder agents list");
    expect(result.err).toContain("builder discover");
  });

  test("fuzzy-matches typos like builder discovr to builder discover", async () => {
    const result = await runCall(sampleTools, {
      plugin: "builder",
      argv: ["discovr"],
      stdin: "",
      cwd: "/tmp",
    });

    expect(result.code).toBe(127);
    expect(result.err).toContain("builder discover");
  });
});

describe("lookCommand page validation and serveWorkspace", () => {
  let root: string;
  let workspace: string;
  let outsideFile: string;
  let target: Target;
  let server: ReturnType<typeof serveWorkspace>;
  let baseUrl: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "look-test-"));
    workspace = join(root, "workspace");
    outsideFile = join(root, "outside.html");
    await writeFile(outsideFile, "<h1>outside secret</h1>");
    target = await createTarget({
      paths: {
        workspace,
        home: join(root, "home"),
        bin: join(root, "bin"),
        state: join(root, "state"),
        socket: join(root, "sock", "s.sock"),
      },
      commands: [],
      token: "test-token",
      isolation: "none",
    });
    await mkdir(join(workspace, "out"), { recursive: true });
    await mkdir(join(workspace, "empty-dir"), { recursive: true });
    await mkdir(join(workspace, "symlink-index"), { recursive: true });
    await writeFile(join(workspace, "out", "index.html"), "<h1>design</h1>");
    await writeFile(
      join(workspace, "routes.html"),
      "<body><script>(onhashchange=()=>console.log((document.body.textContent=location.hash)))()</script></body>",
    );
    await writeFile(join(workspace, "tokens.css"), ":root { --bg: #fff; }");
    await writeFile(join(workspace, "notes.md"), "# notes");
    await symlink(outsideFile, join(workspace, "escape.html"));
    await symlink(
      join(workspace, "out", "index.html"),
      join(workspace, "internal-link.html"),
    );
    await symlink(root, join(workspace, "outside-dir"));
    await symlink(outsideFile, join(workspace, "symlink-index", "index.html"));
    server = serveWorkspace(workspace);
    baseUrl = `http://127.0.0.1:${String(server.port)}`;
  });

  afterAll(async () => {
    await server.stop(true);
    await rm(root, { recursive: true, force: true });
  });

  test("rejects public URLs, non-http schemes, reserved loopback ports, missing/non-HTML files, and workspace escapes", async () => {
    const tool = lookCommand(() => target);
    const call = { cwd: workspace, stdin: "" };

    for (const badUrl of [
      "https://litter.catbox.moe/abc.html",
      "https://example.com",
      "file:///etc/passwd",
      "data:text/html,<h1>hi</h1>",
      "javascript:alert(1)",
      "localhost:5173",
      "http://127.0.0.1:8100/",
      "out/missing.html",
      "notes.md",
      "empty-dir",
      "../outside.html",
      outsideFile,
      "escape.html",
    ]) {
      const result = await tool.run({ url: badUrl }, call);
      expect(typeof result !== "string" && result.isError).toBe(true);
    }
  });

  const shot = (out: string) => {
    const shots = [
      { hash: "#/a", out: "a.png" },
      { hash: "#/b", out },
    ];
    return lookCommand(() => target).run(
      { url: "routes.html#/start", shots },
      { cwd: workspace },
    );
  };

  test("rejects invalid shot destinations before a browser starts", async () => {
    const spawn = spyOn(Bun, "spawn");
    for (const bad of [
      "   ",
      "../nope/escape.png",
      "outside-dir/nope/escape.png",
    ])
      expect(await shot(bad)).toMatchObject({ isError: true });
    expect(existsSync(join(root, "nope"))).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
    spawn.mockRestore();
  });

  testWithBrowser(
    "captures hash routes and fails on bad out",
    async () => {
      const spawn = spyOn(Bun, "spawn");
      const out = "out/.shots/home/default.png";
      const result = await shot(out);
      const calls = JSON.stringify(spawn.mock.calls);
      spawn.mockRestore();
      const [a, b] = [join(workspace, "a.png"), join(workspace, out)];
      expect(result).toMatchObject({
        content: expect.stringContaining(`pass ${JSON.stringify([a, b])}`),
        data: { console: "[log] #/start\n[log] #/a\n[log] #/b" },
      });
      expect(calls.match(/"batch","--bail"/g)).toHaveLength(1);
      expect(await Bun.file(a).bytes()).not.toEqual(await Bun.file(b).bytes());
      expect(await shot("empty-dir")).toMatchObject({ isError: true });
    },
    30_000,
  );

  testWithBrowser(
    "names the element that widens the page, not one its scroller holds in",
    async () => {
      const scroller =
        '<div style="overflow-x:auto"><p class="held" style="width:900px">x</p></div>';
      const culprit =
        '<div class="card"><span class="sr-only" style="position:absolute;left:400px;width:28px">x</span></div>';
      const lookAt = async (body: string) => {
        await writeFile(
          join(workspace, "wide.html"),
          `<!doctype html><body style="margin:0">${body}</body>`,
        );
        return lookCommand(() => target).run(
          { url: "wide.html", width: 390, height: 844 },
          { cwd: workspace },
        );
      };
      expect(await lookAt(scroller + culprit)).toMatchObject({
        content: expect.stringContaining(
          "Page: overflow=yes (428>390px; widest: span.sr-only(right=428px)), brokenImages=0",
        ),
      });
      expect(await lookAt(scroller)).toMatchObject({
        content: expect.stringContaining("Page: overflow=no, brokenImages=0"),
        data: { telemetry: { widest: [] } },
      });
      for (const { body, line } of [
        {
          body: '<div class="outer" style="width:900px"><p class="inner" style="width:410px">x</p></div>',
          line: "(900>390px; widest: div.outer(right=900px), p.inner(right=410px))",
        },
        {
          body: '<svg class="chart wide" style="display:block;width:420px"></svg>',
          line: "(420>390px; widest: svg.chart.wide(right=420px))",
        },
        {
          body: '<div class="hairline" style="width:391px">x</div>',
          line: "(391>390px; widest: div.hairline(right=391px))",
        },
      ])
        expect(await lookAt(body)).toMatchObject({
          content: expect.stringContaining(`Page: overflow=yes ${line}`),
        });
    },
    30_000,
  );

  test("serves workspace files and folder indexes with tightened CSP while blocking traversal, symlinks, and non-GET/HEAD methods", async () => {
    const htmlRes = await fetch(`${baseUrl}/out/index.html`);
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toBe("<h1>design</h1>");
    const csp = htmlRes.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("font-src 'self' data:");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("https:");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(htmlRes.headers.get("x-content-type-options")).toBe("nosniff");

    const folderRes = await fetch(`${baseUrl}/out/`);
    expect(folderRes.status).toBe(200);
    expect(await folderRes.text()).toBe("<h1>design</h1>");

    const headRes = await fetch(`${baseUrl}/tokens.css`, { method: "HEAD" });
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe("");
    const headCsp = headRes.headers.get("content-security-policy") ?? "";
    expect(headCsp).toContain("connect-src 'self'");
    expect(headCsp).not.toContain("https:");

    const traversalRes = await fetch(`${baseUrl}/..%2Foutside.html`);
    expect(traversalRes.status).toBe(404);

    const etcRes = await fetch(`${baseUrl}/..%2F..%2Fetc/passwd`);
    expect(etcRes.status).toBe(404);

    const symlinkRes = await fetch(`${baseUrl}/escape.html`);
    expect(symlinkRes.status).toBe(404);

    const internalSymlinkRes = await fetch(`${baseUrl}/internal-link.html`);
    expect(internalSymlinkRes.status).toBe(404);

    const dirSymlinkRes = await fetch(`${baseUrl}/outside-dir/outside.html`);
    expect(dirSymlinkRes.status).toBe(404);

    const indexSymlinkRes = await fetch(`${baseUrl}/symlink-index/`);
    expect(indexSymlinkRes.status).toBe(404);

    const postRes = await fetch(`${baseUrl}/out/index.html`, {
      method: "POST",
      body: "nope",
    });
    expect(postRes.status).toBe(405);
    expect(postRes.headers.get("allow")).toBe("GET, HEAD");
  });
});
