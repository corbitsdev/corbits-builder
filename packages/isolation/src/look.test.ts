import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type } from "arktype";
import { runCall, serveTarget } from "./host.ts";
import {
  installBrowser,
  LookCall,
  lookCommand,
  publishScreenshot,
  serveWorkspace,
} from "./look.ts";
import { createTarget, type Target } from "./target.ts";
import type { HostTool } from "./tools.ts";

// Without a system browser these would download one.
const testWithBrowser =
  existsSync("/Applications/Google Chrome.app") || Bun.which("google-chrome")
    ? test
    : test.skip;

describe("look browser install", () => {
  let root: string;

  // A Bun script, so the same fake runs where there is no /bin/sh. Windows starts it through a .cmd.
  const fakeCli = async (name: string, script: string) => {
    const body = join(root, `${name}.ts`);
    await writeFile(body, `const args = process.argv.slice(2);\n${script}\n`);
    if (process.platform !== "win32") {
      const path = join(root, name);
      await writeFile(
        path,
        `#!/bin/sh\nexec "${process.execPath}" "${body}" "$@"\n`,
        { mode: 0o755 },
      );
      return path;
    }
    const path = join(root, `${name}.cmd`);
    await writeFile(
      path,
      `@echo off\r\n"${process.execPath}" "${body}" %*\r\n`,
    );
    return path;
  };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "look-browser-"));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("concurrent calls share one install", async () => {
    const home = join(root, "shared");
    const runs = join(root, "runs");
    const cli = await fakeCli(
      "install-ok",
      `require("node:fs").appendFileSync(${JSON.stringify(runs)}, args[0] + " " + process.env.HOME + "\\n");`,
    );
    expect(
      await Promise.all([installBrowser(cli, home), installBrowser(cli, home)]),
    ).toEqual([undefined, undefined]);
    expect(await Bun.file(runs).text()).toBe(`install ${home}\n`);
  });

  test("reports a failed install and lets the next call try again", async () => {
    const home = join(root, "retried");
    const failing = await fakeCli(
      "install-fail",
      `process.stderr.write("offline\\n"); process.exit(1);`,
    );
    expect(await installBrowser(failing, home)).toBe(
      "Could not install a browser for look:\noffline",
    );
    const working = await fakeCli("install-works", "process.exit(0);");
    expect(await installBrowser(working, home)).toBeUndefined();
  });
});

test("a failed or canceled save keeps the earlier screenshot and leaves no staged file", async () => {
  const root = await mkdtemp(join(tmpdir(), "look-publish-"));
  try {
    const folder = join(root, "shots");
    const saved = join(folder, "page.png");
    const shot = join(root, "new.png");
    await mkdir(folder);
    await writeFile(saved, "earlier");
    await writeFile(shot, "new");

    expect(
      await Promise.allSettled([
        publishScreenshot(join(root, "missing.png"), folder, saved),
        publishScreenshot(shot, folder, saved, AbortSignal.abort()),
      ]),
    ).toMatchObject([
      { status: "rejected", reason: { code: "ENOENT" } },
      { status: "rejected", reason: { name: "AbortError" } },
    ]);
    expect(await Bun.file(saved).text()).toBe("earlier");
    expect(await readdir(folder)).toEqual(["page.png"]);

    await publishScreenshot(shot, folder, saved);
    expect(await Bun.file(saved).text()).toBe("new");
    expect(await readdir(folder)).toEqual(["page.png"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

describe("LookCall interactive steps", () => {
  test("accepts values and selectors that only resemble options or durations", () => {
    const parsed = LookCall({
      url: "http://127.0.0.1:5173/",
      steps: [
        { action: "fill", selector: "#amount", value: "-5" },
        { action: "fill", selector: "#amount", value: "" },
        { action: "press", value: "-" },
        { action: "wait", selector: ".toast" },
      ],
    });
    expect(parsed instanceof type.errors).toBe(false);
  });

  test("rejects unsafe host actions and malformed step payloads", () => {
    for (const unsafe of [
      { action: "click", selector: "#save", target: 5 },
      { action: "wait", ms: 10, selector: "#save" },
      { action: "wait", selector: "31000" },
      { action: "wait", selector: "+31000" },
      { action: "click", selector: "--headed" },
      { action: "drag", selector: "#card-1", target: "-p" },
      { action: "fill", selector: "#amount", value: "--headed" },
      { action: "press", value: "--headed" },
      { action: "scroll", direction: "down", px: 0.4 },
      { action: "download", selector: "#file", value: "/tmp/pwn" },
      { action: "upload", selector: "#file", value: "/etc/passwd" },
      { action: "eval", value: "document.cookie" },
      { action: "open", value: "https://example.com" },
      { action: "click" },
      { action: "fill", selector: "#email" },
      { action: "select", selector: "#role" },
      { action: "drag", selector: "#card-1" },
      { action: "press" },
      { action: "scroll", direction: "diagonal" },
      { action: "scroll", direction: "down", px: -10 },
      { action: "scroll", direction: "down", px: 500_000 },
      { action: "wait" },
      { action: "wait", ms: 90_000 },
    ]) {
      const parsed = LookCall({
        url: "http://127.0.0.1:5173/",
        steps: [unsafe],
      });
      expect(parsed instanceof type.errors).toBe(true);
    }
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
      commands: ["builder"],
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

  test("reserves the files port derived from PORT", async () => {
    const { PORT, FILES_PORT } = process.env;
    process.env["PORT"] = "9200";
    delete process.env["FILES_PORT"];
    try {
      const result = await lookCommand(() => target).run(
        { url: "http://127.0.0.1:9201/" },
        { cwd: workspace },
      );
      expect(result).toMatchObject({
        content: expect.stringContaining("Port 9201"),
        isError: true,
      });
    } finally {
      if (PORT === undefined) delete process.env["PORT"];
      else process.env["PORT"] = PORT;
      if (FILES_PORT !== undefined) process.env["FILES_PORT"] = FILES_PORT;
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
    "captures hash routes with only loopback and font hosts allowed, and fails on bad out",
    async () => {
      const spawn = spyOn(Bun, "spawn");
      try {
        const out = "out/.shots/home/default.png";
        const result = await shot(out);
        const [a, b] = [join(workspace, "a.png"), join(workspace, out)];
        expect(result).toMatchObject({
          content: expect.stringContaining(`pass ${JSON.stringify([a, b])}`),
          data: { console: "[log] #/start\n[log] #/a\n[log] #/b" },
        });
        expect(spawn).toHaveBeenCalledWith(
          expect.arrayContaining([
            "--allowed-domains",
            "127.0.0.1,localhost,::1,fonts.googleapis.com,fonts.gstatic.com",
          ]),
          expect.anything(),
        );
        expect(await Bun.file(a).bytes()).not.toEqual(
          await Bun.file(b).bytes(),
        );
        expect(await shot("empty-dir")).toMatchObject({ isError: true });
      } finally {
        spawn.mockRestore();
      }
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

  testWithBrowser(
    "runs steps live in Chrome and names the one that fails",
    async () => {
      await writeFile(
        join(workspace, "form.html"),
        `<!doctype html>
        <body style="height:2000px" onscroll="console.log('scrolled=' + scrollY)">
          <select id="role" onchange="console.log('role=' + this.value)">
            <option value="guest">Guest</option>
            <option value="manager">Manager</option>
          </select>
          <input id="search" type="text" oninput="console.log('search=' + this.value)" />
          <button id="tip" onmouseenter="console.log('hovered=yes')">Hover me</button>
          <script>console.log('loads=' + (sessionStorage.loads = Number(sessionStorage.loads ?? 0) + 1))</script>
        </body>`,
      );
      const result = await lookCommand(() => target).run(
        {
          url: "form.html",
          out: "form-after.png",
          steps: [
            { action: "select", selector: "#role", value: "manager" },
            { action: "fill", selector: "#search", value: "-5" },
            { action: "type", selector: "#search", value: "ok" },
            { action: "hover", selector: "#tip" },
            { action: "scroll", direction: "down", px: 200 },
            { action: "wait", ms: 200 },
            { action: "reload" },
          ],
        },
        { cwd: workspace },
      );
      expect(typeof result !== "string" && result.isError).toBeFalsy();
      const content = typeof result === "string" ? result : result.content;
      for (const seen of [
        "Steps: 7 completed",
        "role=manager",
        "search=-5",
        "search=-5ok",
        "hovered=yes",
        "scrolled=",
        "loads=2",
      ])
        expect(content).toContain(seen);

      expect(
        await lookCommand(() => target).run(
          {
            url: "form.html",
            steps: [
              { action: "hover", selector: "#tip" },
              { action: "click", selector: "#missing" },
            ],
          },
          { cwd: workspace },
        ),
      ).toMatchObject({
        content: expect.stringContaining("Step 2 (click) failed"),
        isError: true,
      });
    },
    30_000,
  );

  testWithBrowser(
    "keeps a page's download and a swapped output folder from writing outside the workspace",
    async () => {
      const name = `look-test-${crypto.randomUUID()}.txt`;
      const download = join(homedir(), "Downloads", name);
      const outside = join(root, "outside-shots");
      const shots = join(workspace, "shots");
      await mkdir(outside);
      const site = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        // The output path has passed its first check by the time the page loads.
        async fetch() {
          await rm(shots, { recursive: true, force: true });
          await symlink(outside, shots);
          return new Response(
            `<a download="${name}" href="data:text/plain,x">x</a><script>document.querySelector("a").click()</script>`,
            { headers: { "content-type": "text/html" } },
          );
        },
      });
      try {
        const result = await lookCommand(() => target).run(
          {
            url: `http://127.0.0.1:${String(site.port)}/`,
            out: "shots/page.png",
            steps: [{ action: "wait", ms: 500 }],
          },
          { cwd: workspace },
        );
        expect(result).toMatchObject({
          content: expect.stringContaining("not a file in your own workspace"),
          isError: true,
        });
        expect(existsSync(join(outside, "page.png"))).toBe(false);
        expect(existsSync(download)).toBe(false);
      } finally {
        await site.stop(true);
        await rm(download, { force: true });
      }
    },
    30_000,
  );

  testWithBrowser(
    "a shell timeout cancels look and keeps the earlier screenshot",
    async () => {
      const saved = join(workspace, "canceled.png");
      await writeFile(saved, "earlier");
      const look = lookCommand(() => target);
      const settled = Promise.withResolvers<unknown>();
      const tool: HostTool = {
        ...look,
        run: async (input, call) => {
          const running = look.run(input, call);
          settled.resolve(Promise.allSettled([running]));
          return running;
        },
      };
      const host = await serveTarget(
        target.paths.socket,
        "test-token",
        () => [tool],
        (text) => text,
      );
      try {
        const steps = JSON.stringify([{ action: "wait", ms: 8000 }]);
        expect(
          await target.exec(
            `builder look --url routes.html --out canceled.png --steps '${steps}'`,
            { timeoutMs: 4000 },
          ),
        ).toMatchObject({ timedOut: true });
        expect(await settled.promise).toMatchObject([
          { status: "rejected", reason: { name: "AbortError" } },
        ]);
        expect(await Bun.file(saved).text()).toBe("earlier");
      } finally {
        await host.stop();
      }
    },
    30_000,
  );

  testWithBrowser(
    "captures screenshots when the browser's HOME is longer than the 103-byte Unix socket limit",
    async () => {
      const previous = process.env["BUILDER_DATA"];
      process.env["BUILDER_DATA"] = join(root, "h".repeat(135));
      try {
        const result = await lookCommand(() => target).run(
          {
            url: "routes.html#/start",
            out: "long-home.png",
            width: 800,
            height: 600,
          },
          { cwd: workspace },
        );
        expect(typeof result !== "string" && result.isError).toBeFalsy();
        expect(existsSync(join(workspace, "long-home.png"))).toBe(true);
      } finally {
        if (previous === undefined) delete process.env["BUILDER_DATA"];
        else process.env["BUILDER_DATA"] = previous;
      }
    },
    30_000,
  );

  test.each(["GET", "HEAD"])(
    "%s allows Google Fonts without widening other workspace CSP directives",
    async (method) => {
      const response = await fetch(`${baseUrl}/out/index.html`, { method });
      expect(response.status).toBe(200);
      const directives = response.headers
        .get("content-security-policy")
        ?.split(";")
        .map((directive) => directive.trim())
        .filter(Boolean);
      expect(directives).toEqual([
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "img-src 'self' data: blob:",
        "font-src 'self' data: https://fonts.gstatic.com",
        "connect-src 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ]);
    },
  );

  test("serves workspace files and folder indexes while blocking traversal, symlinks, and non-GET/HEAD methods", async () => {
    const htmlRes = await fetch(`${baseUrl}/out/index.html`);
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toBe("<h1>design</h1>");
    expect(htmlRes.headers.get("x-content-type-options")).toBe("nosniff");

    const folderRes = await fetch(`${baseUrl}/out/`);
    expect(folderRes.status).toBe(200);
    expect(await folderRes.text()).toBe("<h1>design</h1>");

    const headRes = await fetch(`${baseUrl}/tokens.css`, { method: "HEAD" });
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe("");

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
