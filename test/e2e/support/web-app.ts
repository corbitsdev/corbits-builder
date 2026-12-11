import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { chromium, type Browser, type LaunchOptions } from "@playwright/test";

const ROOT = resolve(import.meta.dir, "../../..");

export type WebApp = {
  url: URL;
  browser: Browser;
  close: () => Promise<void>;
};

export function openHubWebApp(hub: {
  baseUrl: string;
  cookie: string;
}): Promise<WebApp> {
  return openWebApp(async (request) => {
    const url = new URL(request.url);
    const headers = new Headers(request.headers);
    headers.set("cookie", hub.cookie);
    headers.set("origin", hub.baseUrl);
    headers.delete("host");
    const init: RequestInit = { method: request.method, headers };
    if (request.method !== "GET" && request.method !== "HEAD")
      init.body = await request.arrayBuffer();
    return fetch(new URL(url.pathname + url.search, hub.baseUrl), init);
  });
}

export async function openWebApp(
  forward: (request: Request) => Promise<Response>,
): Promise<WebApp> {
  const dist = await mkdtemp(join(tmpdir(), "builder-web-ui-"));
  let server: ReturnType<typeof Bun.serve> | undefined;
  try {
    await build(dist);
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => serve(dist, request, forward),
    });
    const browser = await chromium.launch(launchOptions());
    const running = server;
    return {
      url: running.url,
      browser,
      close: async () => {
        await browser.close();
        await running.stop(true);
        await rm(dist, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await server?.stop(true);
    await rm(dist, { recursive: true, force: true });
    throw error;
  }
}

async function build(dist: string) {
  const building = Bun.spawn(
    ["bun", "run", "--cwd", "apps/web", "build", "--outDir", dist],
    {
      cwd: ROOT,
      env: { ...process.env, NODE_ENV: "production" },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [status, output, errors] = await Promise.all([
    building.exited,
    new Response(building.stdout).text(),
    new Response(building.stderr).text(),
  ]);
  if (status !== 0) throw new Error(`Web build failed: ${output}\n${errors}`);
}

async function serve(
  dist: string,
  request: Request,
  forward: (request: Request) => Promise<Response>,
) {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) return forward(request);
  const filename = resolve(dist, `.${url.pathname}`);
  if (filename !== dist && !filename.startsWith(dist + sep))
    return new Response(null, { status: 404 });
  const file = Bun.file(filename);
  if (url.pathname !== "/" && (await file.exists())) return new Response(file);
  return new Response(Bun.file(resolve(dist, "index.html")));
}

export function launchOptions(): LaunchOptions {
  const launch: LaunchOptions = {};
  const executablePath = process.env["PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"];
  if (executablePath) launch.executablePath = executablePath;
  return launch;
}
