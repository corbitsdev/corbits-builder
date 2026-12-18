import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { LiveApp } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";
import { Preview } from "./preview-runner.ts";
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

describe("Preview", () => {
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

  test("returns 502 (not 503 Refresh) for HTML GET when a managed app has exited", async () => {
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

      run = { command: "exit 1", port: "PORT", extraPorts: [] };
      await preview.keepAlive();
      const deadline = Date.now() + WAIT_TIMEOUT_MS;
      while (Date.now() < deadline) {
        if ((await preview.state()).state === "failed") break;
        await Bun.sleep(POLL_INTERVAL_MS);
      }
      expect((await preview.state()).state).toBe("failed");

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
});
