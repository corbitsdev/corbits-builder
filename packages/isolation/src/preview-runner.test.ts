import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LiveApp } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";
import { Preview } from "./preview-runner.ts";
import { createTarget, type TargetFactory } from "./target.ts";

const WAIT_TIMEOUT_MS = 10_000;
const POLL_INTERVAL_MS = 50;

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

async function waitForRunning(preview: Preview): Promise<LiveApp> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const current = await preview.state();
    if (current.state === "running") return current;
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
      expect(first.url).toBeDefined();
      expect(await (await fetch(first.url!)).text()).toBe("v1");

      // Changing the declared run command restarts the app process behind the same proxy.
      run = { command: serverCommand("v2"), port: "PORT", extraPorts: [] };
      await preview.keepAlive();
      const second = await waitForRunning(preview);
      expect(LiveApp(second) instanceof type.errors).toBe(false);
      expect(second.revision).toBe(2);
      expect(second.url).toBe(first.url);
      expect(await (await fetch(second.url!)).text()).toBe("v2");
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
      const pidBefore = await (await fetch(first.url!)).text();

      preview.bumpRevision();
      const second = await preview.state();
      expect(second.state).toBe("running");
      expect(second.revision).toBe(2);
      expect(second.url).toBe(first.url);
      const pidAfter = await (await fetch(second.url!)).text();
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
      const proxyUrl = running.url!;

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
      const proxyUrl = running.url!;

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
      const proxyUrl = running.url!;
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
});
