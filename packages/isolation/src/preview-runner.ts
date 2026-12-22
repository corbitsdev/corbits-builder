import { existsSync, lstatSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import {
  addBundleFile,
  BOOKKEEPING_DIRECTORIES,
  bundleContent,
  DOCUMENTS_DIRECTORY,
  EXCLUDED_DIRECTORIES,
  excludedFile,
  gitignoreRules,
  inDocuments,
  type GitignoreFile,
} from "@corbits-builder/schemas/app-files";
import type { LiveApp } from "@corbits-builder/schemas/artifact";
import { AppRun } from "@corbits-builder/schemas/installed-workflows";
import { type } from "arktype";
import { isErrnoCode } from "./safe-files.ts";
import type { Server, ServerWebSocket, Subprocess } from "bun";
import { serveLoopback } from "./host.ts";
import {
  createTarget,
  targetSocketPath,
  type Target,
  type TargetFactory,
} from "./target.ts";

type Running = {
  child: Subprocess<"ignore", "pipe", "pipe">;
  port: number;
  portName: string;
  command: string;
  declared: string;
  log: string[];
  logsDrained: Promise<[void, void]>;
  answers: boolean;
  startedAt: number;
  baselineChangeAt: number;
  startupTimer: Timer | undefined;
};
type Ended = {
  error: string;
  log: string[];
  at: number;
  declared: string;
  proxyExhausted?: boolean;
};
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
  /**
   * Host folders the preview may read but never change, such as a repository's .git in its folder.
   * Asked for as each target is made.
   */
  readable?: () => readonly string[];
  /** Per-project package cache root, never shared across projects. */
  cacheDir?: string;
  /** Whether the folder's .gitignore files say which of its files are the app's. */
  gitignore?: boolean;
  /** Optional custom target factory; defaults to the local sandbox target. */
  createTarget?: TargetFactory;
  /** How long a started preview has to bind its port before failing. Defaults to 45_000 ms. */
  startupTimeoutMs?: number;
  /** Bind address for the preview proxy when `ports` is set; ignored without `ports` so previews stay loopback-only. */
  hostname?: string;
  /** Fixed port range for the preview proxy (such as Docker published ports); defaults to any free port. */
  ports?: { from: number; to: number };
};

// The page keeps the app alive every 15 seconds; a minute without that means no one is looking.
const IDLE_MS = 60_000;
// A started app that never binds its port is wedged; fail and stop it instead of spinning forever.
const STARTUP_TIMEOUT_MS = 45_000;
const LOG_DRAIN_MS = 200;
const LOG_LINES = 40;
const BUILDER_FOLDERS: ReadonlySet<string> = new Set(BOOKKEEPING_DIRECTORIES);
const COOKIE_PREFIX_START = "__cb_";
// Previews are served on localhost, the workspace's own site, so browsers keep an app's session cookies in its iframe.
// Browsers share cookies across every port of localhost or 127.0.0.1, so each preview namespaces app cookies and drops Builder auth cookies.
const BUILDER_COOKIE =
  /^(?:builder_local_session$|(?:__(?:secure|host)-)?better-auth\.)/i;
const DEFAULT_BLOCKED_PORTS: readonly number[] = [8100, 8101];
// Where an agent reports project values; Builder reads it when the work is filed.
export const VALUES_FILE = "out/values.json";
// An address the app already runs at, which Builder serves without starting anything.
export const ADDRESS_VALUE = "app.preview";

const PreviewUrl = type("string.url.parse");
const RETRY_PREVIEW_HTML =
  '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="1"><title>Starting app preview</title><p>Starting app preview…</p>';
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "[::1]",
]);
const PROXY_PORTS_EXHAUSTED =
  "No live preview port is free right now. Close another open project and try again in a minute.";

function declaredRun(values: Readonly<Record<string, unknown>> | undefined) {
  const run = values?.["stack.run"];
  if (run === undefined || run === null) return undefined;
  return AppRun(run);
}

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

/**
 * How an app folder is read. A folder someone else works in while it is read, such as a person's own
 * repository, sets `gitignore`: the listing then honours each .gitignore it passes, and a file or
 * folder that vanishes on the way, or that this process may not read, is left out rather than failing
 * the read.
 */
export type AppFolderReading = { gitignore?: boolean };

const leavesOut = (reading: AppFolderReading, cause: unknown) =>
  reading.gitignore === true &&
  ["ENOENT", "EACCES", "EPERM"].some((code) => isErrnoCode(cause, code));

/** The app's files, with when each last changed, leaving out installs, builds, Builder's folders and secrets. */
export async function appFiles(
  folder: string,
  reading: AppFolderReading = {},
): Promise<{ path: string; changedAt: number }[]> {
  const found: { path: string; changedAt: number }[] = [];
  const { root, gitignores: outer } =
    reading.gitignore === true
      ? await gitignoresAbove(folder)
      : { root: folder, gitignores: [] };
  const walk = async (
    directory: string,
    above: readonly GitignoreFile[],
    ignoredAbove: ReturnType<typeof gitignoreRules>,
  ) => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (cause) {
      // An app folder no agent has written yet holds nothing.
      if (isErrnoCode(cause, "ENOENT") || leavesOut(reading, cause)) return;
      throw cause;
    }
    let gitignores = above;
    let ignored = ignoredAbove;
    if (
      reading.gitignore === true &&
      entries.some((entry) => entry.name === ".gitignore" && entry.isFile())
    ) {
      const text = await readGitignore(directory, reading);
      gitignores = [...above, { base: relative(root, directory), text }];
      ignored = gitignoreRules(gitignores);
    }
    const leftOut = (path: string, isDirectory: boolean) => {
      if (reading.gitignore !== true) return false;
      return (
        inDocuments(relative(folder, path)) ||
        ignored(relative(root, path), isDirectory)
      );
    };
    const subdirs: string[] = [];
    const files: string[] = [];
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRECTORIES.has(entry.name) && !leftOut(path, true))
          subdirs.push(path);
      } else if (
        entry.isFile() &&
        // A linked worktree's .git is a file.
        !(reading.gitignore === true && entry.name === ".git") &&
        !excludedFile(entry.name) &&
        !leftOut(path, false)
      )
        files.push(path);
    }
    await Promise.all([
      ...subdirs.map((dir) => walk(dir, gitignores, ignored)),
      ...files.map(async (path) => {
        let changedAt;
        try {
          changedAt = (await stat(path)).mtimeMs;
        } catch (cause) {
          if (leavesOut(reading, cause)) return;
          throw cause;
        }
        found.push({ path: relative(folder, path), changedAt });
      }),
    ]);
  };
  await walk(folder, outer, gitignoreRules(outer));
  return found.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * The .gitignore files above a folder inside a repository, which git follows there too, with the
 * repository's root that their rules are given from. When they leave out the folder, or whatever is
 * in it, it is read by its own alone, since the person chose it all the same.
 */
async function gitignoresAbove(
  folder: string,
): Promise<{ root: string; gitignores: GitignoreFile[] }> {
  const alone = { root: folder, gitignores: [] };
  const above: string[] = [];
  let root = folder;
  while (!existsSync(join(root, ".git"))) {
    root = dirname(root);
    if (above.includes(root) || root === folder) return alone;
    above.push(root);
  }
  const gitignores: GitignoreFile[] = [];
  for (const directory of above)
    // Git follows no link to one either.
    if (
      lstatSync(join(directory, ".gitignore"), {
        throwIfNoEntry: false,
      })?.isFile()
    )
      gitignores.push({
        base: relative(root, directory),
        text: await readGitignore(directory, { gitignore: true }),
      });
  const ignored = gitignoreRules(gitignores);
  const anything = join(relative(root, folder), crypto.randomUUID());
  return ignored(anything) ? alone : { root, gitignores };
}

async function readGitignore(
  directory: string,
  reading: AppFolderReading,
): Promise<string> {
  try {
    return await Bun.file(join(directory, ".gitignore")).text();
  } catch (cause) {
    if (!leavesOut(reading, cause)) throw cause;
    return "";
  }
}

/** The app as an app document's content, the files an export ships. */
export async function appBundle(
  folder: string,
  files: readonly { path: string }[],
  reading: AppFolderReading = {},
) {
  const bundle = { files: {}, binary: {} };
  for (const { path } of files) {
    if (path === VALUES_FILE) continue;
    let bytes;
    try {
      bytes = await Bun.file(join(folder, path)).bytes();
    } catch (cause) {
      if (leavesOut(reading, cause)) continue;
      throw cause;
    }
    addBundleFile(bundle, path, bytes);
  }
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
  private proxy: ReturnType<typeof serveLoopback> | undefined;
  private target: Target | undefined;
  private idle: Timer | undefined;
  private closed = false;
  private revision = 0;
  private lock: Promise<void> = Promise.resolve();
  private readonly cookiePrefix: string;

  constructor(private readonly options: PreviewOptions) {
    this.cookiePrefix = previewCookiePrefix(options.root, options.folder);
  }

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
    if (this.closed) return Promise.resolve({ state: "stopped" });
    return this.serialized(() => {
      if (this.closed) return Promise.resolve({ state: "stopped" });
      return this.readState();
    });
  }

  private async readState(): Promise<LiveApp> {
    if (this.closed) return { state: "stopped" };
    const address = declaredAddress(
      this.options.values(),
      this.options.blockedPorts,
    );
    if (address) {
      if (!(await answers(address))) {
        await this.releaseProxy();
        return this.closed
          ? { state: "stopped" }
          : {
              state: "failed",
              error: `Nothing answers at ${address.href}.`,
              log: [],
            };
      }
      if (this.closed) return { state: "stopped" };
      const proxyError = this.ensureProxy();
      if (proxyError !== undefined)
        return { state: "failed", error: proxyError, log: [] };
      if (this.closed || this.proxy?.port === undefined)
        return { state: "stopped" };
      return {
        state: "running",
        url: `http://localhost:${String(this.proxy.port)}${address.pathname}${address.search}`,
      };
    }
    const app = this.app;
    if (app) {
      if (!app.answers && (await answers(localAddress(app.port)))) {
        if (!this.closed && this.app === app) this.markAnswering(app);
      }
      if (this.closed) return { state: "stopped" };
      if (this.app === app) {
        if (app.answers && this.proxy?.port !== undefined) {
          return {
            state: "running",
            url: `http://localhost:${String(this.proxy.port)}`,
            revision: this.revision,
          };
        }
        if (Date.now() - app.startedAt >= this.startupTimeoutMs()) {
          await this.failStartup(app);
          if (this.closed) return { state: "stopped" };
        } else {
          return { state: "starting", phase: "starting", log: app.log };
        }
      }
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
    if (
      run === undefined ||
      (await appFiles(this.options.folder, this.options)).length === 0
    )
      return this.closed ? { state: "stopped" } : { state: "not_built" };
    return { state: "stopped" };
  }

  /** Someone is looking: run the app as declared, and keep it running another minute. */
  keepAlive(): Promise<LiveApp> {
    if (this.closed) return Promise.resolve({ state: "stopped" });
    return this.serialized(async () => {
      if (this.closed) return { state: "stopped" };
      clearTimeout(this.idle);
      this.idle = setTimeout(() => void this.stopLocked(), IDLE_MS);
      const values = this.options.values();
      const address = declaredAddress(values, this.options.blockedPorts);
      const run = declaredRun(values);
      if (
        address !== undefined ||
        run === undefined ||
        run instanceof type.errors
      ) {
        await this.stop();
        if (address === undefined) await this.releaseProxy();
      } else {
        const declared = JSON.stringify(run);
        if (
          this.app
            ? this.app.declared !== declared
            : await this.changedSinceEnd(declared)
        ) {
          if (this.closed) return { state: "stopped" };
          await this.stop();
          if (this.closed) return { state: "stopped" };
          await this.start(run);
        }
        if (this.app === undefined) await this.releaseProxy();
      }
      if (this.closed) return { state: "stopped" };
      return this.readState();
    });
  }

  /** Advances the live preview revision when app files are saved while the same process keeps running. */
  bumpRevision(): void {
    if (this.closed || this.app === undefined || !this.app.answers) return;
    this.revision += 1;
  }

  close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.idle);
    this.idle = undefined;
    return this.serialized(async () => {
      clearTimeout(this.idle);
      this.idle = undefined;
      await this.stop();
      const socketDir = this.target
        ? dirname(this.target.paths.socket)
        : undefined;
      await this.target?.close?.();
      this.target = undefined;
      if (socketDir !== undefined) {
        await rm(socketDir, { recursive: true, force: true });
      }
      await this.releaseProxy();
    });
  }

  private startupTimeoutMs(): number {
    const value = this.options.startupTimeoutMs;
    return value !== undefined && Number.isFinite(value) && value > 0
      ? value
      : STARTUP_TIMEOUT_MS;
  }

  private markAnswering(app: Running) {
    if (app.answers) return;
    app.answers = true;
    this.revision += 1;
    clearTimeout(app.startupTimer);
    app.startupTimer = undefined;
  }

  private timeoutStartup(app: Running): Promise<void> {
    return this.serialized(async () => {
      if (this.closed || this.app !== app || app.answers) return;
      if (await answers(localAddress(app.port))) {
        if (!this.closed && this.app === app) this.markAnswering(app);
        return;
      }
      if (this.closed) return;
      await this.failStartup(app);
    });
  }

  private async failStartup(app: Running): Promise<void> {
    if (this.closed || this.app !== app || app.answers) return;
    clearTimeout(app.startupTimer);
    app.startupTimer = undefined;
    this.app = undefined;
    if (this.target) await this.target.stop(app.child);
    await Promise.race([app.logsDrained, Bun.sleep(LOG_DRAIN_MS)]);
    await this.releaseProxy();
    if (this.closed) return;
    this.ended = {
      error: startupTimeoutMessage(
        app.command,
        app.portName,
        this.startupTimeoutMs(),
      ),
      log: app.log,
      at: app.baselineChangeAt,
      declared: app.declared,
    };
  }

  private stopLocked(): Promise<void> {
    return this.serialized(async () => {
      await this.stop();
      await this.releaseProxy();
    });
  }

  private async releaseProxy(): Promise<void> {
    const proxy = this.proxy;
    this.proxy = undefined;
    await proxy?.stop(true);
  }

  private async changedSinceEnd(declared: string) {
    const files = await appFiles(this.options.folder, this.options);
    if (files.length === 0) return false;
    return (
      this.ended === undefined ||
      this.ended.proxyExhausted === true ||
      this.ended.declared !== declared ||
      files.some((file) => file.changedAt > (this.ended?.at ?? 0))
    );
  }

  private async start(run: AppRun): Promise<void> {
    if (this.closed) return;
    const baselineChangeAt = latestChangeAt(
      await appFiles(this.options.folder, this.options),
    );
    if (this.closed) return;
    const declared = JSON.stringify(run);
    const proxyError = this.ensureProxy();
    if (proxyError !== undefined) {
      this.ended = {
        error: proxyError,
        log: [],
        at: baselineChangeAt,
        declared,
        proxyExhausted: true,
      };
      return;
    }
    const ports: Record<string, string> = {};
    let child: Running["child"];
    try {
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
        ...(this.options.readable ? { readable: this.options.readable() } : {}),
        allowLocalBinding: true,
        ...(this.options.cacheDir ? { cacheDir: this.options.cacheDir } : {}),
      });
      if (this.closed) {
        await this.releaseProxy();
        return;
      }
      child = this.target.start(run.command, ports);
    } catch (cause) {
      await this.releaseProxy();
      throw cause;
    }
    const log: string[] = [];
    const logsDrained = Promise.all([
      keepLog(child.stdout, log),
      keepLog(child.stderr, log),
    ]);
    const app: Running = {
      child,
      port: Number(ports[run.port]),
      portName: run.port,
      command: run.command,
      declared,
      log,
      logsDrained,
      answers: false,
      startedAt: Date.now(),
      baselineChangeAt,
      startupTimer: undefined,
    };
    app.startupTimer = setTimeout(
      () => void this.timeoutStartup(app),
      this.startupTimeoutMs(),
    );
    this.app = app;
    this.ended = undefined;
    void (async () => {
      const code = await app.child.exited;
      await this.serialized(async () => {
        if (this.closed || this.app !== app) return;
        clearTimeout(app.startupTimer);
        app.startupTimer = undefined;
        this.app = undefined;
        await Promise.race([app.logsDrained, Bun.sleep(LOG_DRAIN_MS)]);
        await this.releaseProxy();
        if (this.closed) return;
        this.ended = {
          error: `${run.command} exited with code ${String(code)}.`,
          log: app.log,
          at: app.baselineChangeAt,
          declared: app.declared,
        };
      });
    })();
  }

  private async stop() {
    const app = this.app;
    if (app) {
      clearTimeout(app.startupTimer);
      app.startupTimer = undefined;
    }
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

  private bindProxy(port: number) {
    return serveLoopback<Socket["data"]>({
      ...(this.options.ports !== undefined &&
      this.options.hostname !== undefined
        ? { hostname: this.options.hostname }
        : {}),
      port,
      fetch: this.serveHandler.bind(this),
      websocket: this.websocketHandlers(),
    });
  }

  private ensureProxy(): string | undefined {
    if (this.proxy !== undefined) return undefined;
    const ports = this.options.ports;
    if (ports === undefined) {
      this.proxy = this.bindProxy(0);
      return undefined;
    }
    for (let port = ports.from; port <= ports.to; port++) {
      try {
        this.proxy = this.bindProxy(port);
        return undefined;
      } catch (cause) {
        if (!isErrnoCode(cause, "EADDRINUSE")) throw cause;
      }
    }
    return PROXY_PORTS_EXHAUSTED;
  }

  private websocketHandlers(): NonNullable<
    Parameters<typeof Bun.serve<Socket["data"]>>[0]["websocket"]
  > {
    return {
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
        upstream.onerror = () => socket.close(1011, "The app's socket failed.");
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
    };
  }

  private async serveHandler(
    request: Request,
    server: Server<Socket["data"]>,
  ): Promise<Response | undefined> {
    const url = new URL(request.url);
    let parts: string[];
    try {
      parts = url.pathname.split("/").map((part) => decodeURIComponent(part));
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    // Builder's folders hold agent inputs, skills and documents outside the app's public files.
    if (
      parts.some(
        (part) =>
          BUILDER_FOLDERS.has(part) ||
          (this.options.gitignore === true && part === DOCUMENTS_DIRECTORY),
      )
    )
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
      const queue: (string | Uint8Array<ArrayBuffer>)[] = [];
      const data = { url: wsTarget.href, protocol, queue };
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
    const cookie = forwardCookies(headers.get("cookie"), this.cookiePrefix);
    if (cookie !== undefined) headers.set("cookie", cookie);
    else headers.delete("cookie");
    headers.set("host", target.host);
    try {
      const upstream = await fetch(target, {
        method: request.method,
        headers,
        body: request.body,
        redirect: "manual",
        decompress: false,
      });
      const responseHeaders = new Headers(upstream.headers);
      responseHeaders.delete("set-cookie");
      for (const setCookie of upstream.headers.getSetCookie()) {
        const namespaced = namespaceSetCookie(setCookie, this.cookiePrefix);
        if (namespaced !== undefined)
          responseHeaders.append("set-cookie", namespaced);
      }
      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: responseHeaders,
      });
    } catch (cause) {
      if (this.app !== undefined && isHtmlNavigation(request))
        return retryPreviewResponse();
      return new Response(
        `The app did not answer: ${cause instanceof Error ? cause.message : String(cause)}`,
        { status: 502 },
      );
    }
  }
}

function localAddress(port: number) {
  return `http://127.0.0.1:${String(port)}/`;
}

function previewCookiePrefix(root: string, folder: string): string {
  const hash = new Bun.CryptoHasher("sha256")
    .update(`${resolve(root)}\0${resolve(folder)}`)
    .digest("hex")
    .slice(0, 8);
  return `${COOKIE_PREFIX_START}${hash}_`;
}

function forwardCookies(
  header: string | null,
  prefix: string,
): string | undefined {
  if (!header) return undefined;
  const kept: string[] = [];
  for (const raw of header.split(";")) {
    const pair = raw.trim();
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    if (!name.startsWith(prefix)) continue;
    const original = name.slice(prefix.length);
    if (original === "" || BUILDER_COOKIE.test(original)) continue;
    kept.push(`${original}=${pair.slice(eq + 1)}`);
  }
  return kept.length > 0 ? kept.join("; ") : undefined;
}

function namespaceSetCookie(
  setCookie: string,
  prefix: string,
): string | undefined {
  const semi = setCookie.indexOf(";");
  const pair = semi === -1 ? setCookie : setCookie.slice(0, semi);
  const eq = pair.indexOf("=");
  const name = eq === -1 ? "" : pair.slice(0, eq).trim();
  // Browsers resend a nameless cookie (=name=value) without the leading equals sign, so drop empty names.
  if (name === "" || BUILDER_COOKIE.test(name)) return undefined;
  const attrs =
    semi === -1
      ? ""
      : setCookie.slice(semi).replace(/;\s*domain\s*=[^;]*/gi, "");
  return `${prefix}${name}=${pair.slice(eq + 1)}${attrs}`;
}

function isHtmlNavigation(request: Request): boolean {
  return (
    request.method === "GET" &&
    (request.headers.get("accept")?.includes("text/html") ?? false)
  );
}

function retryPreviewResponse(): Response {
  return new Response(RETRY_PREVIEW_HTML, {
    status: 503,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      refresh: "1",
    },
  });
}

function latestChangeAt(files: readonly { changedAt: number }[]): number {
  return files.reduce((latest, file) => Math.max(latest, file.changedAt), 0);
}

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

function startupTimeoutMessage(
  command: string,
  portName: string,
  timeoutMs: number,
): string {
  const duration =
    timeoutMs >= 1_000 && timeoutMs % 1_000 === 0
      ? `${String(timeoutMs / 1_000)}s`
      : `${String(timeoutMs)}ms`;
  return `${command} did not listen on $${portName} within ${duration}.`;
}

async function keepLog(stream: ReadableStream<Uint8Array>, log: string[]) {
  const decoder = new TextDecoder();
  let partial = "";
  try {
    for await (const bytes of stream) {
      const lines = (partial + decoder.decode(bytes, { stream: true })).split(
        "\n",
      );
      partial = lines.pop() ?? "";
      log.push(...lines.filter((line) => line.trim() !== ""));
      if (log.length > LOG_LINES) log.splice(0, log.length - LOG_LINES);
    }
    const tail = (partial + decoder.decode()).trim();
    if (tail !== "") {
      log.push(tail);
      if (log.length > LOG_LINES) log.splice(0, log.length - LOG_LINES);
    }
  } catch {
    // Stream closed while stopping the process; keep whatever was buffered.
  }
}
