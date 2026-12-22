import { describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import {
  DOCUMENTS_DIRECTORY,
  SCRATCH_DIRECTORY,
} from "@corbits-builder/schemas/app-files";
import { LiveApp } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";
import { appFiles, Preview } from "./preview-runner.ts";
import { createTarget, type TargetFactory } from "./target.ts";

type RunningPreview = LiveApp & { url: string };

const WAIT_TIMEOUT_MS = 10_000;
const POLL_INTERVAL_MS = 50;
const HAS_IPV6_LOOPBACK = Object.values(networkInterfaces())
  .flat()
  .some((address) => address?.address === "::1");

const unsandboxedTarget: TargetFactory = (options) =>
  createTarget({ ...options, isolation: "none" });

function serverCommand(body: string): string {
  const script = `Bun.serve({ hostname: "127.0.0.1", port: Number(process.env.PORT), fetch: () => new Response(${JSON.stringify(body)}) });`;
  return `${JSON.stringify(process.execPath)} -e ${JSON.stringify(script)}`;
}

function pidServerCommand(): string {
  const script = `Bun.serve({ hostname: "127.0.0.1", port: Number(process.env.PORT), fetch: () => new Response(String(process.pid)) });`;
  return `${JSON.stringify(process.execPath)} -e ${JSON.stringify(script)}`;
}

async function isReachable(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(200) });
    return true;
  } catch {
    return false;
  }
}

async function canBindPort(
  port: number,
  hostname = "0.0.0.0",
): Promise<boolean> {
  try {
    const listener = Bun.serve({
      hostname,
      port,
      fetch: () => new Response("probe"),
    });
    await listener.stop(true);
    return true;
  } catch {
    return false;
  }
}

async function reserveFreePort(): Promise<number> {
  const probe = Bun.serve({
    hostname: "0.0.0.0",
    port: 0,
    fetch: () => new Response("probe"),
  });
  const { port } = probe;
  await probe.stop(true);
  if (port === undefined) throw new Error("Expected a free ephemeral port");
  return port;
}

async function reachableNonLoopbackIp(): Promise<string | undefined> {
  const candidates = Object.values(networkInterfaces())
    .flat()
    .filter(
      (iface): iface is NonNullable<typeof iface> =>
        iface !== undefined && iface.family === "IPv4" && !iface.internal,
    )
    .map((iface) => iface.address);
  if (candidates.length === 0) return undefined;
  const probe = Bun.serve({
    hostname: "0.0.0.0",
    port: 0,
    fetch: () => new Response("ok"),
  });
  try {
    for (const ip of candidates) {
      if (await isReachable(`http://${ip}:${String(probe.port)}/`)) return ip;
    }
    return undefined;
  } finally {
    await probe.stop(true);
  }
}

async function waitForFailed(preview: Preview): Promise<LiveApp> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const current = await preview.state();
    if (current.state === "failed") return current;
    await Bun.sleep(POLL_INTERVAL_MS);
  }
  throw new Error("Timed out waiting for preview to fail.");
}

async function waitForRunning(preview: Preview): Promise<RunningPreview> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const current = await preview.state();
    if (current.state === "running" && current.url) {
      return { ...current, url: current.url };
    }
    if (current.state === "failed") {
      throw new Error(
        `Preview failed before running: ${current.error ?? "unknown"}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
  throw new Error("Timed out waiting for preview to run.");
}

async function createPreviewFixture() {
  const root = await mkdtemp(join(tmpdir(), "preview-runner-"));
  const folder = join(root, "app");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "index.txt"), "hello\n");
  return { root, folder };
}

describe("appFiles in a folder with .gitignore files", () => {
  test("lists only what git would track, when told to follow them", async () => {
    const folder = await mkdtemp(join(tmpdir(), "builder-app-files-"));
    try {
      const files = {
        ".gitignore": "build/\n*.log\n",
        "index.html": "<p>Hi</p>",
        "debug.log": "noise",
        "build/out.js": "built",
        "src/.gitignore": "generated\n!keep.log\n",
        "src/keep.log": "taken back from the root's *.log",
        "src/main.ts": "main",
        "src/generated/types.ts": "made",
        "src/build": "a file, which build/ does not name",
      };
      for (const [path, text] of Object.entries(files)) {
        await mkdir(join(folder, path, ".."), { recursive: true });
        await writeFile(join(folder, path), text);
      }
      const listed = async (gitignore: boolean) =>
        (await appFiles(folder, { gitignore })).map(({ path }) => path);
      expect(await listed(true)).toEqual([
        ".gitignore",
        "index.html",
        "src/.gitignore",
        "src/build",
        "src/keep.log",
        "src/main.ts",
      ]);
      expect(await listed(false)).toContain("src/generated/types.ts");
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe("a folder inside a repository", () => {
  const listedIn = async (ignore: string, inside = "apps/web") => {
    const root = await mkdtemp(join(tmpdir(), "builder-above-"));
    const folder = join(root, inside);
    try {
      await mkdir(join(root, ".git"));
      await writeFile(join(root, ".gitignore"), ignore);
      await mkdir(join(folder, ".next"), { recursive: true });
      await writeFile(join(folder, "index.ts"), "1");
      await writeFile(join(folder, "service-account.json"), "{}");
      await writeFile(join(folder, ".next", "built.js"), "1");
      return (await appFiles(folder, { gitignore: true })).map(
        ({ path }) => path,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };

  test("leaves out what the .gitignore files above it leave out", async () => {
    expect(await listedIn("service-account.json\n.next/\n")).toEqual([
      "index.ts",
    ]);
    expect(await listedIn("/apps/web/.next\n/index.ts\n")).toEqual([
      "index.ts",
      "service-account.json",
    ]);
  });

  test("is read by its own rules when those above leave it out as a whole", async () => {
    expect(await listedIn("apps/\n")).toContain("index.ts");
    expect(await listedIn("*\n")).toContain("index.ts");
    expect(await listedIn("*\n!*/\n")).toContain("index.ts");
    expect(await listedIn("/apps/web/*\n!/apps/web/a.md\n")).toContain(
      "index.ts",
    );
  });

  test("leaves out the .git file of a linked worktree", async () => {
    const folder = await mkdtemp(join(tmpdir(), "builder-linked-"));
    try {
      await writeFile(join(folder, ".git"), "gitdir: /elsewhere");
      await writeFile(join(folder, "a.ts"), "1");
      expect(
        (await appFiles(folder, { gitignore: true })).map(({ path }) => path),
      ).toEqual(["a.ts"]);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

const testSeatbelt = process.platform === "darwin" ? test : test.skip;

describe("Preview", () => {
  testSeatbelt(
    "keeps Builder's folders out of the app and unchanged by its command",
    async () => {
      const { root, folder } = await createPreviewFixture();
      const documents = join(folder, DOCUMENTS_DIRECTORY);
      await mkdir(documents);
      await writeFile(join(documents, "brief.md"), "# Brief");
      const script = `Bun.serve({ hostname: "127.0.0.1", port: Number(process.env.PORT), fetch: () => new Response(Bun.file("written")) });`;
      const preview = new Preview({
        folder,
        root,
        readable: () => [documents],
        gitignore: true,
        values: () => ({
          "stack.run": {
            command: `(echo x > ${DOCUMENTS_DIRECTORY}/brief.md && echo changed || echo refused) > written; ${JSON.stringify(process.execPath)} -e ${JSON.stringify(script)}`,
            port: "PORT",
            extraPorts: [],
          },
        }),
      });
      try {
        await preview.keepAlive();
        const { url } = await waitForRunning(preview);
        expect((await (await fetch(url)).text()).trim()).toBe("refused");
        expect(await Bun.file(join(documents, "brief.md")).text()).toBe(
          "# Brief",
        );
        for (const directory of [DOCUMENTS_DIRECTORY, SCRATCH_DIRECTORY]) {
          const served = await fetch(`${url}/${directory}/brief.md`);
          expect(served.status).toBe(404);
        }
        expect(
          (await appFiles(folder, { gitignore: true }))
            .map(({ path }) => path)
            .sort(),
        ).toEqual(["index.txt", "written"]);
      } finally {
        await preview.close();
        await rm(root, { recursive: true, force: true });
      }
    },
    30_000,
  );

  test.each([
    { of: "a folder project", gitignore: true, status: 404 },
    { of: "any other app", gitignore: false, status: 200 },
  ])(
    "answers $status for builder-documents in $of",
    async ({ gitignore, status }) => {
      const { root, folder } = await createPreviewFixture();
      const preview = new Preview({
        folder,
        root,
        gitignore,
        values: () => ({
          "stack.run": {
            command: serverCommand("served"),
            port: "PORT",
            extraPorts: [],
          },
        }),
        createTarget: unsandboxedTarget,
      });
      try {
        await preview.keepAlive();
        const { url } = await waitForRunning(preview);
        for (const path of [
          "/builder-documents/brief.md",
          "//builder-documents/brief.md",
          "/@fs/app/builder-documents/brief.md",
          "/%62uilder-documents/brief.md",
        ])
          expect((await fetch(`${url}${path}`)).status).toBe(status);
        await mkdir(join(folder, DOCUMENTS_DIRECTORY));
        await writeFile(join(folder, DOCUMENTS_DIRECTORY, "brief.md"), "");
        const listed = await appFiles(folder, { gitignore });
        expect(
          listed.some(({ path }) => path.startsWith(DOCUMENTS_DIRECTORY)),
        ).toBe(!gitignore);
      } finally {
        await preview.close();
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  test("starts revision at 1 when the app answers and increments to 2 after a restart", async () => {
    const { root, folder } = await createPreviewFixture();
    let run = { command: serverCommand("v1"), port: "PORT", extraPorts: [] };
    const preview = new Preview({
      folder,
      root,
      values: () => ({ "stack.run": run }),
      createTarget: unsandboxedTarget,
    });
    try {
      await preview.keepAlive();
      const first = await waitForRunning(preview);
      expect(LiveApp(first) instanceof type.errors).toBe(false);
      expect(first.revision).toBe(1);
      const { url } = first;
      expect(url).toMatch(/^http:\/\/localhost:\d+$/);
      expect(await (await fetch(url)).text()).toBe("v1");
      const addresses = ["127.0.0.1"];
      if (HAS_IPV6_LOOPBACK) addresses.push("[::1]");
      for (const address of addresses) {
        const response = await fetch(url.replace("localhost", address));
        expect(await response.text()).toBe("v1");
      }

      // Changing the declared run command restarts the app process behind the same proxy.
      run = { command: serverCommand("v2"), port: "PORT", extraPorts: [] };
      await preview.keepAlive();
      const second = await waitForRunning(preview);
      expect(LiveApp(second) instanceof type.errors).toBe(false);
      expect(second.revision).toBe(2);
      expect(second.url).toBe(first.url);
      expect(await (await fetch(second.url)).text()).toBe("v2");
    } finally {
      await preview.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("bumpRevision advances revision while running without restarting and is a no-op before answering or after close", async () => {
    const { root, folder } = await createPreviewFixture();
    let run = { command: "sleep 30", port: "PORT", extraPorts: [] };
    const preview = new Preview({
      folder,
      root,
      values: () => ({ "stack.run": run }),
      createTarget: unsandboxedTarget,
    });
    try {
      // No-op while stopped (no running process).
      preview.bumpRevision();

      // No-op while starting (process has not answered yet).
      const starting = await preview.keepAlive();
      expect(starting.state).toBe("starting");
      preview.bumpRevision();

      run = { command: pidServerCommand(), port: "PORT", extraPorts: [] };
      await preview.keepAlive();
      const first = await waitForRunning(preview);
      expect(first.revision).toBe(1);
      expect(first.url).toBeDefined();
      const pidBefore = await (await fetch(first.url)).text();

      preview.bumpRevision();
      const second = await preview.state();
      expect(second.state).toBe("running");
      expect(second.revision).toBe(2);
      expect(second.url).toBe(first.url);
      const pidAfter = await (await fetch(first.url)).text();
      expect(pidAfter).toBe(pidBefore);

      // No-op after close.
      await preview.close();
      preview.bumpRevision();
      expect((await preview.state()).state).toBe("stopped");
    } finally {
      await preview.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("returns 503 with Refresh: 1 for HTML GET during upstream refusal and 502 for non-HTML requests", async () => {
    const { root, folder } = await createPreviewFixture();
    let run = { command: serverCommand("ready"), port: "PORT", extraPorts: [] };
    const preview = new Preview({
      folder,
      root,
      values: () => ({ "stack.run": run }),
      createTarget: unsandboxedTarget,
    });
    try {
      await preview.keepAlive();
      const running = await waitForRunning(preview);
      const proxyUrl = running.url;

      // Switch to a process that never binds $PORT so proxy requests hit ECONNREFUSED while starting.
      run = { command: "sleep 30", port: "PORT", extraPorts: [] };
      const restarting = await preview.keepAlive();
      expect(restarting.state).toBe("starting");

      const htmlResponse = await fetch(proxyUrl, {
        headers: { accept: "text/html,application/xhtml+xml" },
      });
      expect(htmlResponse.status).toBe(503);
      expect(htmlResponse.headers.get("refresh")).toBe("1");
      expect(htmlResponse.headers.get("cache-control")).toBe("no-store");
      expect(htmlResponse.headers.get("content-type")).toContain("text/html");
      expect(await htmlResponse.text()).toContain(
        '<meta http-equiv="refresh" content="1">',
      );

      const apiResponse = await fetch(proxyUrl, {
        headers: { accept: "application/json" },
      });
      expect(apiResponse.status).toBe(502);
      expect(await apiResponse.text()).toContain("The app did not answer:");

      const postHtmlResponse = await fetch(proxyUrl, {
        method: "POST",
        headers: { accept: "text/html" },
      });
      expect(postHtmlResponse.status).toBe(502);
    } finally {
      await preview.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("returns 502 (not 503 Refresh) for HTML GET when declared app.preview is unreachable", async () => {
    const { root, folder } = await createPreviewFixture();
    // Bind and immediately release an ephemeral port so nothing listens on it.
    const probe = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response("ok"),
    });
    const deadUrl = `http://127.0.0.1:${String(probe.port)}/`;
    const liveValues: Record<string, unknown> = { "app.preview": deadUrl };
    const preview = new Preview({
      folder,
      root,
      values: () => liveValues,
      createTarget: unsandboxedTarget,
    });
    try {
      const running = await preview.state();
      expect(running.state).toBe("running");
      const proxyUrl = running.url;
      if (!proxyUrl) throw new Error("Expected preview URL");
      await probe.stop(true);

      const htmlResponse = await fetch(proxyUrl, {
        headers: { accept: "text/html,application/xhtml+xml" },
      });
      expect(htmlResponse.status).toBe(502);
      expect(htmlResponse.headers.get("refresh")).toBeNull();
    } finally {
      await preview.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("namespaces app cookies, strips Domain, keeps Expires commas and authorization, and round-trips", async () => {
    const { root, folder } = await createPreviewFixture();
    const expires = "Expires=Wed, 21 Oct 2037 07:28:00 GMT";
    const setCookies = [
      `app=1; Path=/; DOMAIN=localhost; ${expires}; HttpOnly`,
      "Builder_Local_Session=x; Path=/",
      "=builder_local_session=x",
      "=spoof=1",
      "__secure-Better-Auth.session_token=x; Secure",
      "builder_local_session_hint=2",
    ];
    const app = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: ({ headers }) =>
        Response.json([headers.get("cookie"), headers.get("authorization")], {
          headers: setCookies.map((cookie) => ["set-cookie", cookie]),
        }),
    });
    const opts = {
      folder,
      root,
      values: () => ({ "app.preview": app.url.href }),
    };
    const preview = new Preview(opts);
    const reopened = new Preview(opts);
    try {
      const previewUrl = (await preview.state()).url;
      if (!previewUrl) throw new Error("expected preview url");
      const login = await fetch(previewUrl, {
        headers: {
          authorization: "Bearer app",
          cookie:
            "BUILDER_local_session=x; app=unprefixed; Better-Auth.session_token=x; __Host-better-auth.a=x; b=2",
        },
      });
      expect(await login.json()).toEqual([null, "Bearer app"]);
      const issued = login.headers.getSetCookie();
      expect(issued).toHaveLength(2);
      expect(issued[0]).toMatch(/^__cb_[^;]+_app=1\b/);
      expect(issued[0]).toContain(expires);
      expect(issued[0]).toContain("Path=/");
      expect(issued[0]).toContain("HttpOnly");
      expect(issued[0]).not.toMatch(/;\s*domain=/i);

      const jar = [
        ...issued.map((header) => header.split(";")[0] ?? ""),
        "BUILDER_local_session=x",
        "Better-Auth.session_token=x",
        "unprefixed=9",
      ].join("; ");
      const roundTrip = await fetch(previewUrl, {
        headers: { authorization: "Bearer app", cookie: jar },
      });
      expect(await roundTrip.json()).toEqual([
        "app=1; builder_local_session_hint=2",
        "Bearer app",
      ]);

      // A reopened Preview for the same folder/root derives the same deterministic prefix.
      const reopenedUrl = (await reopened.state()).url;
      if (!reopenedUrl) throw new Error("expected reopened preview url");
      const afterRestart = await fetch(reopenedUrl, {
        headers: { cookie: jar },
      });
      expect(await afterRestart.json()).toEqual([
        "app=1; builder_local_session_hint=2",
        null,
      ]);
    } finally {
      await preview.close();
      await reopened.close();
      await app.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  });

  test("isolates cookies across two previews on localhost", async () => {
    const base = await mkdtemp(join(tmpdir(), "preview-cookies-"));
    let spoofHeader = "";
    const makeApp = (sid: string) =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (req) => {
          const { pathname } = new URL(req.url);
          if (pathname === "/login")
            return new Response(null, {
              status: 302,
              headers: {
                location: "/me",
                "set-cookie": `sid=${sid}; Path=/; HttpOnly`,
              },
            });
          if (pathname === "/spoof")
            return new Response("ok", {
              headers: { "set-cookie": `${spoofHeader}=hijacked; Path=/` },
            });
          return Response.json({ cookie: req.headers.get("cookie") });
        },
      });
    const appA = makeApp("session-a");
    const appB = makeApp("session-b");
    const previewA = new Preview({
      folder: join(base, "a/app"),
      root: join(base, "a"),
      values: () => ({ "app.preview": appA.url.href }),
    });
    const previewB = new Preview({
      folder: join(base, "b/app"),
      root: join(base, "b"),
      values: () => ({ "app.preview": appB.url.href }),
    });
    try {
      const urlA = (await previewA.state()).url;
      const urlB = (await previewB.state()).url;
      if (!urlA || !urlB) throw new Error("expected both preview urls");
      const loginA = await fetch(`${urlA}login`, { redirect: "manual" });
      const loginB = await fetch(`${urlB}login`, { redirect: "manual" });
      expect(loginA.status).toBe(302);
      expect(loginA.headers.get("location")).toBe("/me");
      const cookieA = loginA.headers.getSetCookie()[0]?.split(";")[0];
      const cookieB = loginB.headers.getSetCookie()[0]?.split(";")[0];
      const prefixA = cookieA?.match(/^(.*_)sid=/)?.[1];
      const prefixB = cookieB?.match(/^(.*_)sid=/)?.[1];
      if (!prefixA || !prefixB)
        throw new Error("Expected prefixed session cookies");
      expect(prefixA).not.toBe(prefixB);

      // App A cannot overwrite app B's cookie even if it uses B's exact cookie name.
      spoofHeader = `${prefixB}sid`;
      const spoof = await fetch(`${urlA}spoof`);
      const spoofCookie = spoof.headers.getSetCookie()[0]?.split(";")[0];
      expect(spoofCookie).toBe(`${prefixA}${spoofHeader}=hijacked`);

      const jar = [cookieA, cookieB].join("; ");
      const meA = await fetch(`${urlA}me`, { headers: { cookie: jar } });
      const meB = await fetch(`${urlB}me`, {
        headers: { cookie: `${jar}; ${spoofCookie}` },
      });
      expect(await meA.json()).toEqual({ cookie: "sid=session-a" });
      expect(await meB.json()).toEqual({ cookie: "sid=session-b" });
    } finally {
      await previewA.close();
      await previewB.close();
      await appA.stop(true);
      await appB.stop(true);
      await rm(base, { recursive: true, force: true });
    }
  });

  test("scopes ports and hostname only when ports are set, persists exhaustion in state, and keeps fault copy plain", async () => {
    const { root: runRoot, folder: runFolder } = await createPreviewFixture();
    const base = await mkdtemp(join(tmpdir(), "preview-range-"));
    const lanIp = await reachableNonLoopbackIp();
    const upstream = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response("ok"),
    });
    const probeA = Bun.serve({
      hostname: "0.0.0.0",
      port: 0,
      fetch: () => new Response("taken-a"),
    });
    const probeB = Bun.serve({
      hostname: "0.0.0.0",
      port: 0,
      fetch: () => new Response("taken-b"),
    });
    const portA = probeA.port;
    const portB = probeB.port;
    if (portA === undefined || portB === undefined)
      throw new Error("expected probe ports");
    const [taken, spare] = portA < portB ? [probeA, probeB] : [probeB, probeA];
    const takenPort = Math.min(portA, portB);
    const sparePort = Math.max(portA, portB);
    await spare.stop(true);

    let values: Record<string, unknown> = { "app.preview": upstream.url.href };
    const preview = new Preview({
      folder: join(base, "app"),
      root: base,
      values: () => values,
      hostname: "0.0.0.0",
      ports: { from: takenPort, to: sparePort },
    });
    const loopbackOnly = new Preview({
      folder: join(base, "app-loopback"),
      root: base,
      values: () => ({ "app.preview": upstream.url.href }),
      hostname: "0.0.0.0",
    });
    const blocker = new Preview({
      folder: join(base, "blocker"),
      root: join(base, "blocker-root"),
      values: () => ({ "app.preview": upstream.url.href }),
      hostname: "0.0.0.0",
      ports: { from: takenPort, to: takenPort },
    });
    const exhaustedAddress = new Preview({
      folder: join(base, "app-exhausted"),
      root: base,
      values: () => ({ "app.preview": upstream.url.href }),
      hostname: "0.0.0.0",
      ports: { from: takenPort, to: takenPort },
    });
    const exhaustedRun = new Preview({
      folder: runFolder,
      root: runRoot,
      values: () => ({
        "stack.run": {
          command: serverCommand("recovered"),
          port: "PORT",
          extraPorts: [],
        },
      }),
      hostname: "0.0.0.0",
      ports: { from: takenPort, to: takenPort },
      createTarget: unsandboxedTarget,
    });
    try {
      const running = await preview.state();
      expect(running.state).toBe("running");
      if (!running.url) throw new Error("expected preview url");
      const parsed = new URL(running.url);
      expect(parsed.protocol).toBe("http:");
      expect(parsed.hostname).toBe("localhost");
      const boundPort = Number(parsed.port);
      expect(boundPort).toBeGreaterThan(takenPort);
      expect(boundPort).toBeLessThanOrEqual(sparePort);
      expect(await canBindPort(boundPort)).toBe(false);

      // Without ports configured, hostname is ignored so previews stay loopback-only.
      const localRunning = await loopbackOnly.state();
      expect(localRunning.state).toBe("running");
      if (!localRunning.url) throw new Error("expected loopback preview url");
      const localPort = Number(new URL(localRunning.url).port);

      const reachableUrls = [
        `http://127.0.0.1:${String(boundPort)}/`,
        `http://127.0.0.1:${String(localPort)}/`,
      ];
      const unreachableUrls: string[] = [];
      if (lanIp !== undefined) {
        reachableUrls.push(`http://${lanIp}:${String(boundPort)}/`);
        unreachableUrls.push(`http://${lanIp}:${String(localPort)}/`);
      }
      if (HAS_IPV6_LOOPBACK) {
        reachableUrls.push(`http://[::1]:${String(localPort)}/`);
        unreachableUrls.push(`http://[::1]:${String(boundPort)}/`);
      }
      for (const url of reachableUrls) {
        expect(await (await fetch(url)).text()).toBe("ok");
      }
      for (const url of unreachableUrls) {
        expect(await isReachable(url)).toBe(false);
      }

      // Free takenPort from the probe and let blocker own it so closing blocker frees a port for exhaustedRun.
      await taken.stop(true);
      expect((await blocker.state()).state).toBe("running");

      // Exhausted ports fail cleanly without leaking internal env names, and state() stays failed after keepAlive().
      const addrFailed = await exhaustedAddress.state();
      expect(addrFailed).toMatchObject({ state: "failed", log: [] });
      expect(addrFailed.error).toBeTruthy();
      expect(addrFailed.error).not.toContain("LIVE_APP_PORTS");

      const runFailed = await exhaustedRun.keepAlive();
      expect(runFailed).toMatchObject({ state: "failed", log: [] });
      expect(runFailed.error).toBeTruthy();
      expect(runFailed.error).not.toContain("LIVE_APP_PORTS");
      expect(await exhaustedRun.state()).toEqual(runFailed);
      expect(await exhaustedRun.keepAlive()).toEqual(runFailed);

      // Closing the blocking project lets the next keepAlive() recover without editing app files.
      await blocker.close();
      await exhaustedRun.keepAlive();
      const recovered = await waitForRunning(exhaustedRun);
      expect(await (await fetch(recovered.url)).text()).toBe("recovered");

      // Clearing the preview releases the proxy listener so the port can be reused.
      values = {};
      await preview.keepAlive();
      expect(await canBindPort(boundPort)).toBe(true);
    } finally {
      await preview.close();
      await loopbackOnly.close();
      await blocker.close();
      await exhaustedAddress.close();
      await exhaustedRun.close();
      await taken.stop(true);
      await upstream.stop(true);
      await rm(base, { recursive: true, force: true });
      await rm(runRoot, { recursive: true, force: true });
    }
  });

  test("never pre-binds dead app.preview and releases proxy ports on !answers, timeout, and crash across keepAlive polls", async () => {
    const { root, folder } = await createPreviewFixture();
    const deadUrl = `http://127.0.0.1:${String(await reserveFreePort())}/`;

    const liveProbe = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response("live"),
    });
    const port = await reserveFreePort();

    let address = deadUrl;
    const addrPreview = new Preview({
      folder: join(root, "addr"),
      root: join(root, "addr-root"),
      values: () => ({ "app.preview": address }),
      hostname: "0.0.0.0",
      ports: { from: port, to: port },
    });

    const timeoutPreview = new Preview({
      folder,
      root,
      values: () => ({
        "stack.run": { command: "sleep 30", port: "PORT", extraPorts: [] },
      }),
      hostname: "0.0.0.0",
      ports: { from: port, to: port },
      startupTimeoutMs: 60,
      createTarget: unsandboxedTarget,
    });

    let crashRun = {
      command: serverCommand("ready"),
      port: "PORT",
      extraPorts: [],
    };
    const crashPreview = new Preview({
      folder,
      root: join(root, "crash-root"),
      values: () => ({ "stack.run": crashRun }),
      hostname: "0.0.0.0",
      ports: { from: port, to: port },
      startupTimeoutMs: 5_000,
      createTarget: unsandboxedTarget,
    });
    try {
      // Dead app.preview does not pre-bind a scarce proxy port on state() or keepAlive().
      expect((await addrPreview.state()).state).toBe("failed");
      expect(await canBindPort(port)).toBe(true);
      expect((await addrPreview.keepAlive()).state).toBe("failed");
      expect(await canBindPort(port)).toBe(true);

      // Once app.preview answers it binds the port, and releases it if the target stops answering.
      address = liveProbe.url.href;
      expect((await addrPreview.keepAlive()).state).toBe("running");
      expect(await canBindPort(port)).toBe(false);
      await liveProbe.stop(true);
      expect((await addrPreview.keepAlive()).state).toBe("failed");
      expect(await canBindPort(port)).toBe(true);

      // Startup timeout releases the proxy port and keeps it free across subsequent keepAlive() polls.
      expect((await timeoutPreview.keepAlive()).state).toBe("starting");
      expect((await waitForFailed(timeoutPreview)).state).toBe("failed");
      expect(await canBindPort(port)).toBe(true);
      expect((await timeoutPreview.keepAlive()).state).toBe("failed");
      expect(await canBindPort(port)).toBe(true);
      await timeoutPreview.close();

      // A running preview releases its proxy port when the app process crashes and stays free across polls.
      await crashPreview.keepAlive();
      await waitForRunning(crashPreview);
      expect(await canBindPort(port)).toBe(false);

      crashRun = { command: "exit 1", port: "PORT", extraPorts: [] };
      await crashPreview.keepAlive();
      expect((await waitForFailed(crashPreview)).state).toBe("failed");
      expect(await canBindPort(port)).toBe(true);
      expect((await crashPreview.keepAlive()).state).toBe("failed");
      expect(await canBindPort(port)).toBe(true);
    } finally {
      await addrPreview.close();
      await timeoutPreview.close();
      await crashPreview.close();
      await liveProbe.stop(true);
      await rm(root, { recursive: true, force: true });
    }
  });

  test("releases the proxy port when target creation or process start throws", async () => {
    const { root, folder } = await createPreviewFixture();
    const port = await reserveFreePort();
    let failMode: "create" | "start" = "create";
    const preview = new Preview({
      folder,
      root,
      values: () => ({
        "stack.run": { command: "sleep 30", port: "PORT", extraPorts: [] },
      }),
      hostname: "0.0.0.0",
      ports: { from: port, to: port },
      createTarget: async (options) => {
        if (failMode === "create") throw new Error("sandbox setup failed");
        const target = await unsandboxedTarget(options);
        return {
          ...target,
          start: () => {
            throw new Error("spawn failed");
          },
        };
      },
    });
    try {
      await assert.rejects(preview.keepAlive(), {
        message: "sandbox setup failed",
      });
      expect(await canBindPort(port)).toBe(true);

      failMode = "start";
      await assert.rejects(preview.keepAlive(), { message: "spawn failed" });
      expect(await canBindPort(port)).toBe(true);
    } finally {
      await preview.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});

const describeSeatbelt =
  process.platform === "darwin" ? describe : describe.skip;

describeSeatbelt("a sandboxed preview", () => {
  test("serves the app its command starts", async () => {
    const { root, folder } = await createPreviewFixture();
    const preview = new Preview({
      folder,
      root,
      values: () => ({
        "stack.run": {
          command: serverCommand("sandboxed"),
          port: "PORT",
        },
      }),
    });
    try {
      await preview.keepAlive();
      const { url } = await waitForRunning(preview);
      expect(await (await fetch(url)).text()).toBe("sandboxed");
    } finally {
      await preview.close();
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
