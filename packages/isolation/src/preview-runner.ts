import { readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import {
  addBundleFile,
  bundleContent,
  EXCLUDED_DIRECTORIES,
  excludedFile,
  INPUTS_DIRECTORY,
} from "@corbits-builder/schemas/app-files";
import type { LiveApp } from "@corbits-builder/schemas/artifact";
import { AppRun } from "@corbits-builder/schemas/installed-workflows";
import { type } from "arktype";
import type { Server, ServerWebSocket, Subprocess } from "bun";
import {
  createTarget,
  targetSocketPath,
  type Target,
  type TargetFactory,
} from "./target.ts";

type Running = {
  child: Subprocess<"ignore", "pipe", "pipe">;
  port: number;
  declared: string;
  log: string[];
  answers: boolean;
};
type Ended = { error: string; log: string[]; at: number };
type Socket = ServerWebSocket<{
  url: string;
  protocol: string | undefined;
  upstream?: WebSocket;
  queue: (string | Uint8Array<ArrayBuffer>)[];
}>;

export type PreviewOptions = {
  folder: string;
  /** Host folder for the sandbox's home and settings. */
  root: string;
  /** The project's values now, whose stack.run says how the app starts. */
  values: () => Readonly<Record<string, unknown>>;
  /** Loopback ports belonging to the host that may never be proxied as previews. */
  blockedPorts?: readonly number[];
  /** Additional host folders the preview sandbox may not read. */
  denyRead?: readonly string[];
  /** Per-project package cache root, never shared across projects. */
  cacheDir?: string;
  /** Optional custom target factory; defaults to the local sandbox target. */
  createTarget?: TargetFactory;
};

// An agent's skills sit beside its inputs; neither is part of the app.
const SKILLS = ".skills";
// The page keeps the app alive every 15 seconds; a minute without that means no one is looking.
const IDLE_MS = 60_000;
const LOG_LINES = 40;
const BUILDER_FOLDERS: ReadonlySet<string> = new Set([
  INPUTS_DIRECTORY,
  SKILLS,
  ".builder",
]);
const DEFAULT_BLOCKED_PORTS: readonly number[] = [8100, 8101];
// Where an agent reports project values; Builder reads it when the work is filed.
export const VALUES_FILE = "out/values.json";
// An address the app already runs at, which Builder serves without starting anything.
export const ADDRESS_VALUE = "app.preview";

const ErrnoError = type({ code: "string" });
const PreviewUrl = type("string.url.parse");

function declaredRun(values: Readonly<Record<string, unknown>> | undefined) {
  const run = values?.["stack.run"];
  if (run === undefined || run === null) return undefined;
  return AppRun(run);
}

const isErrnoCode = (cause: unknown, code: string) => {
  const parsed = ErrnoError(cause);
  return !(parsed instanceof type.errors) && parsed.code === code;
};

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "[::1]",
]);

/** Only loopback addresses outside Builder's own server and files ports may be proxied as previews. */
export function isAllowedPreviewUrl(
  url: URL,
  blockedPorts: readonly number[] = DEFAULT_BLOCKED_PORTS,
): boolean {
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (!LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) return false;
  const port =
    url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
  return !blockedPorts.includes(port);
}

function declaredAddress(
  values: Readonly<Record<string, unknown>>,
  blockedPorts?: readonly number[],
): URL | undefined {
  const url = PreviewUrl(values[ADDRESS_VALUE]);
  if (url instanceof type.errors) return undefined;
  return isAllowedPreviewUrl(url, blockedPorts) ? url : undefined;
}

const hidden = (name: string) =>
  EXCLUDED_DIRECTORIES.has(name) || name === SKILLS;

/** The app's files, with when each last changed, leaving out installs, builds, Builder's folders and secrets. */
export async function appFiles(
  folder: string,
): Promise<{ path: string; changedAt: number }[]> {
  const found: { path: string; changedAt: number }[] = [];
  const walk = async (directory: string) => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (cause) {
      // An app folder no agent has written yet holds nothing.
      if (isErrnoCode(cause, "ENOENT")) return;
      throw cause;
    }
    const subdirs: string[] = [];
    const files: string[] = [];
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory() && !hidden(entry.name)) subdirs.push(path);
      else if (entry.isFile() && !excludedFile(entry.name)) files.push(path);
    }
    await Promise.all([
      ...subdirs.map((dir) => walk(dir)),
      ...files.map(async (path) => {
        found.push({
          path: relative(folder, path),
          changedAt: (await stat(path)).mtimeMs,
        });
      }),
    ]);
  };
  await walk(folder);
  return found.sort((a, b) => a.path.localeCompare(b.path));
}

/** The app as an app document's content, the files an export ships. */
export async function appBundle(
  folder: string,
  files: readonly { path: string }[],
) {
  const bundle = { files: {}, binary: {} };
  for (const { path } of files)
    if (path !== VALUES_FILE)
      addBundleFile(bundle, path, await Bun.file(join(folder, path)).bytes());
  return bundleContent(bundle).content;
}

/**
 * Runs the app from its folder in a sandbox while someone keeps it alive, and serves it on an origin
 * of its own: HTTP and WebSockets pass through, so a dev server's live reload works. The run command
 * reloads changed files itself; Builder starts it again only when the declared run changes or, after
 * it ended, when a file changes.
 */
export class Preview {
  private app: Running | undefined;
  private ended: Ended | undefined;
  private proxy: Server<Socket["data"]> | undefined;
  private target: Target | undefined;
  private idle: Timer | undefined;
  private lock: Promise<void> = Promise.resolve();

  constructor(private readonly options: PreviewOptions) {}

  private async serialized<T>(work: () => Promise<T>): Promise<T> {
    const previous = this.lock;
    let release!: () => void;
    this.lock = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await work();
    } finally {
      release();
    }
  }

  /** How the app stands. A starting app is asked once whether it answers yet. */
  state(): Promise<LiveApp> {
    return this.serialized(() => this.readState());
  }

  private async readState(): Promise<LiveApp> {
    const address = declaredAddress(
      this.options.values(),
      this.options.blockedPorts,
    );
    if (address) {
      this.proxy ??= this.serve();
      if (!(await answers(address)))
        return {
          state: "failed",
          error: `Nothing answers at ${address.href}.`,
          log: [],
        };
      return {
        state: "running",
        url: `http://127.0.0.1:${String(this.proxy.port)}${address.pathname}${address.search}`,
      };
    }
    const app = this.app;
    if (app) {
      app.answers ||= await answers(localAddress(app.port));
      return app.answers && this.proxy
        ? {
            state: "running",
            url: `http://127.0.0.1:${String(this.proxy.port)}`,
          }
        : { state: "starting", phase: "starting", log: app.log };
    }
    if (this.ended)
      return { state: "failed", error: this.ended.error, log: this.ended.log };
    const run = declaredRun(this.options.values());
    if (run instanceof type.errors)
      return {
        state: "failed",
        error: `stack.run is not a run command: ${run.summary}`,
        log: [],
      };
    if (run === undefined || (await appFiles(this.options.folder)).length === 0)
      return { state: "not_built" };
    return { state: "stopped" };
  }

  /** Someone is looking: run the app as declared, and keep it running another minute. */
  keepAlive(): Promise<LiveApp> {
    return this.serialized(async () => {
      clearTimeout(this.idle);
      this.idle = setTimeout(() => void this.stopLocked(), IDLE_MS);
      const values = this.options.values();
      const run = declaredRun(values);
      if (
        declaredAddress(values, this.options.blockedPorts) ||
        run === undefined ||
        run instanceof type.errors
      )
        await this.stop();
      else if (
        this.app
          ? this.app.declared !== JSON.stringify(run)
          : await this.changedSinceEnd()
      ) {
        await this.stop();
        await this.start(run);
      }
      return this.readState();
    });
  }

  close(): Promise<void> {
    return this.serialized(async () => {
      clearTimeout(this.idle);
      await this.stop();
      const socketDir = this.target
        ? dirname(this.target.paths.socket)
        : undefined;
      await this.target?.close?.();
      this.target = undefined;
      if (socketDir !== undefined) {
        await rm(socketDir, { recursive: true, force: true });
      }
      await this.proxy?.stop(true);
      this.proxy = undefined;
    });
  }

  private stopLocked(): Promise<void> {
    return this.serialized(() => this.stop());
  }

  private async changedSinceEnd() {
    const files = await appFiles(this.options.folder);
    if (files.length === 0) return false;
    return (
      this.ended === undefined ||
      files.some((file) => file.changedAt > (this.ended?.at ?? 0))
    );
  }

  private async start(run: AppRun) {
    const ports: Record<string, string> = {};
    for (const name of [run.port, ...run.extraPorts])
      ports[name] = String(freePort());
    const makeTarget = this.options.createTarget ?? createTarget;
    this.target ??= await makeTarget({
      paths: {
        workspace: this.options.folder,
        home: join(this.options.root, "preview", "home"),
        bin: join(this.options.root, "preview", "bin"),
        state: join(this.options.root, "preview", "state"),
        socket: targetSocketPath(
          join(tmpdir(), "bsock"),
          `${String(Bun.hash(join(this.options.root, "preview"))).slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`,
        ),
      },
      commands: [],
      token: crypto.randomUUID(),
      denyRead: this.options.denyRead ?? [dirname(this.options.root)],
      allowLocalBinding: true,
      ...(this.options.cacheDir ? { cacheDir: this.options.cacheDir } : {}),
    });
    const app: Running = {
      child: this.target.start(run.command, ports),
      port: Number(ports[run.port]),
      declared: JSON.stringify(run),
      log: [],
      answers: false,
    };
    this.app = app;
    this.ended = undefined;
    void keepLog(app.child.stdout, app.log);
    void keepLog(app.child.stderr, app.log);
    void (async () => {
      const code = await app.child.exited;
      if (this.app !== app) return;
      this.app = undefined;
      this.ended = {
        error: `${run.command} exited with code ${String(code)}.`,
        log: app.log,
        at: Date.now(),
      };
    })();
    this.proxy ??= this.serve();
  }

  private async stop() {
    const app = this.app;
    this.app = undefined;
    this.ended = undefined;
    if (app && this.target) await this.target.stop(app.child);
  }

  /** Where the proxy sends each request: the declared address, else the app Builder started. */
  private upstream(): URL | undefined {
    return (
      declaredAddress(this.options.values(), this.options.blockedPorts) ??
      (this.app && new URL(localAddress(this.app.port)))
    );
  }

  private serve() {
    return Bun.serve<Socket["data"]>({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request, server) => {
        const url = new URL(request.url);
        let parts: string[];
        try {
          parts = url.pathname
            .split("/")
            .map((part) => decodeURIComponent(part));
        } catch {
          return new Response("Bad Request", { status: 400 });
        }
        // Builder's folders in the workspace (inputs, skills, the design) are never served.
        if (parts.some((part) => BUILDER_FOLDERS.has(part)))
          return new Response("Not found", { status: 404 });
        const upstream = this.upstream();
        if (!upstream)
          return new Response("The app is not running.", { status: 502 });
        const target = new URL(upstream.href);
        target.pathname = url.pathname;
        target.search = url.search;
        if (target.origin !== upstream.origin)
          return new Response("Bad Request", { status: 400 });
        if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
          const protocol = request.headers
            .get("sec-websocket-protocol")
            ?.split(",")[0]
            ?.trim();
          const wsTarget = new URL(target.href);
          wsTarget.protocol = wsTarget.protocol === "https:" ? "wss:" : "ws:";
          const data = { url: wsTarget.href, protocol, queue: [] };
          const upgraded = server.upgrade(request, {
            data,
            ...(protocol
              ? { headers: { "sec-websocket-protocol": protocol } }
              : {}),
          });
          return upgraded
            ? undefined
            : new Response("WebSocket upgrade failed.", { status: 400 });
        }
        const headers = new Headers(request.headers);
        // Strip Builder's session credentials so generated previews on loopback cannot read them.
        headers.delete("cookie");
        headers.delete("authorization");
        headers.set("host", target.host);
        try {
          const upstream = await fetch(target, {
            method: request.method,
            headers,
            body: request.body,
            redirect: "manual",
            decompress: false,
          });
          // Strip Set-Cookie so a generated preview on localhost cannot overwrite Builder's session cookie.
          const responseHeaders = new Headers(upstream.headers);
          responseHeaders.delete("set-cookie");
          return new Response(upstream.body, {
            status: upstream.status,
            statusText: upstream.statusText,
            headers: responseHeaders,
          });
        } catch (cause) {
          return new Response(
            `The app did not answer: ${cause instanceof Error ? cause.message : String(cause)}`,
            { status: 502 },
          );
        }
      },
      websocket: {
        open(socket) {
          const upstream = new WebSocket(
            socket.data.url,
            socket.data.protocol ? [socket.data.protocol] : [],
          );
          upstream.binaryType = "arraybuffer";
          upstream.onopen = () => {
            for (const message of socket.data.queue.splice(0))
              upstream.send(message);
          };
          upstream.onmessage = (event: MessageEvent<string | ArrayBuffer>) =>
            socket.send(event.data);
          upstream.onclose = (event) =>
            socket.close(event.code === 1005 ? 1000 : event.code, event.reason);
          upstream.onerror = () =>
            socket.close(1011, "The app's socket failed.");
          socket.data.upstream = upstream;
        },
        message(socket, message) {
          const data =
            typeof message === "string" ? message : new Uint8Array(message);
          const upstream = socket.data.upstream;
          if (upstream?.readyState === WebSocket.OPEN) upstream.send(data);
          else socket.data.queue.push(data);
        },
        close(socket) {
          socket.data.upstream?.close();
        },
      },
    });
  }
}

const localAddress = (port: number) => `http://127.0.0.1:${String(port)}/`;

/** Whether anything answers HTTP at the address, as Builder's host reaches it. */
export async function answers(address: string | URL) {
  try {
    await fetch(address, {
      redirect: "manual",
      signal: AbortSignal.timeout(2000),
    });
    return true;
  } catch {
    // Refused or silent: not serving yet.
    return false;
  }
}

function freePort() {
  const listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {} },
  });
  const { port } = listener;
  listener.stop(true);
  return port;
}

async function keepLog(stream: ReadableStream<Uint8Array>, log: string[]) {
  const decoder = new TextDecoder();
  let partial = "";
  for await (const bytes of stream) {
    const lines = (partial + decoder.decode(bytes, { stream: true })).split(
      "\n",
    );
    partial = lines.pop() ?? "";
    log.push(...lines.filter((line) => line.trim() !== ""));
    if (log.length > LOG_LINES) log.splice(0, log.length - LOG_LINES);
  }
}
