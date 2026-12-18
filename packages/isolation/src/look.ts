import { constants, existsSync, lstatSync, realpathSync } from "node:fs";
import {
  copyFile,
  type FileHandle,
  lstat,
  mkdir,
  mkdtemp,
  open,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { type } from "arktype";
import { unwrapHostname } from "./private-ip.ts";
import { atInside, isErrnoCode } from "./safe-files.ts";
import type { Target } from "./target.ts";
import type { HostTool, ToolResult } from "./tools.ts";

type PageTelemetry = typeof PageTelemetrySchema.infer;

type LookStep = typeof LookStep.infer;

type Capture = { hash: string; out: string | undefined; saved: string };

type LookOptions = {
  currentTarget: Target;
  cwd: string;
  captures: readonly Capture[];
  size: readonly [number, number] | undefined;
  scheme: "dark" | "light" | undefined;
  steps: readonly LookStep[];
  signal: AbortSignal | undefined;
};

type BatchCommand = { args: readonly string[]; failure: string };

type ResolvedLookPage =
  | { ok: true; href: string }
  | { ok: true; root: string; page: string; hash: string }
  | { ok: false; error: string };

const PageTelemetrySchema = type({
  overflow: "boolean",
  scrollWidth: "number",
  innerWidth: "number",
  widest: "string[]",
  brokenImages: "number",
});

const BatchResults = type("string.json.parse").to(
  type({ success: "boolean", "error?": "string | null" }).array(),
);

// agent-browser reads a leading "-" in a selector, or "--" in a value, as one of its options.
const Selector = type("/^[^-]/");
const Value = type("/^(?!--)/");

const LookStep = type({
  "+": "reject",
  action: "'click' | 'dblclick' | 'hover' | 'scrollintoview'",
  selector: Selector,
})
  .or({
    "+": "reject",
    action: "'fill' | 'type' | 'select'",
    selector: Selector,
    value: Value,
  })
  .or({
    "+": "reject",
    action: "'drag'",
    selector: Selector,
    target: Selector,
  })
  .or({ "+": "reject", action: "'press'", value: "/^(?!--)./" })
  .or({
    "+": "reject",
    action: "'scroll'",
    direction: "'up' | 'down' | 'left' | 'right'",
    "px?": "1 <= number.integer <= 100000",
  })
  .or({ "+": "reject", action: "'reload'" })
  // agent-browser reads a bare number as milliseconds, which would pass the limit on ms.
  .or({
    "+": "reject",
    action: "'wait'",
    selector: /^(?!\+?\d+$)[^-]/,
  })
  .or({ "+": "reject", action: "'wait'", ms: "1 <= number.integer <= 30000" });

const LookShot = type({ hash: "/^#\\//", out: "/\\S/" });

export const LookCall = type({
  url: "string > 0",
  "out?": "string",
  "width?": "number > 0",
  "height?": "number > 0",
  "scheme?": "'dark' | 'light'",
  "steps?": LookStep.array(),
  "shots?": LookShot.array().atLeastLength(1).atMostLength(32),
});

const BROWSER = "agent-browser";
// The package's own install, then the repository root's when the installer hoists it there.
const LOCAL_CLI_PATHS = [
  join(import.meta.dir, "..", "node_modules", ".bin", BROWSER),
  join(import.meta.dir, "..", "..", "..", "node_modules", ".bin", BROWSER),
] as const;
const BROWSER_CLI =
  LOCAL_CLI_PATHS.find((path) => existsSync(path)) ?? LOCAL_CLI_PATHS[0];
const BROWSER_DOWN =
  "Builder's host browser failed, and no browser can start inside your sandbox";
// Longer than agent-browser's own three 120-second download attempts, so it only ends a stuck install.
const INSTALL_TIMEOUT_MS = 600_000;
// .scratch is left out of saved code, so a default shot never lands in the person's app.
const DEFAULT_OUT = ".scratch/look.png";
// A scroller holds its wide content in, except an absolute child whose offsetParent is outside it.
const TELEMETRY_JS = `(() => {
  const { scrollWidth } = document.documentElement;
  const overflow = scrollWidth > window.innerWidth;
  const right = (el) => Math.round(el.getBoundingClientRect().right + window.scrollX);
  const widensPage = (el) => {
    let at = el;
    while (at && at !== document.body) {
      const { position, overflowX } = getComputedStyle(at);
      if (position === "fixed" || (at !== el && overflowX !== "visible")) return false;
      at = position === "absolute" ? at.offsetParent : at.parentElement;
    }
    return true;
  };
  const name = (el) => [el.localName, ...[...el.classList].slice(0, 2)].join(".");
  const wide = overflow
    ? [...document.body.querySelectorAll("*")].filter((el) => right(el) > window.innerWidth && widensPage(el))
    : [];
  const widest = wide
    .filter((el) => !wide.some((other) => other !== el && el.contains(other) && right(other) >= right(el)))
    .sort((a, b) => right(b) - right(a))
    .map((el) => {
      const owner = name(el) === el.localName && el.parentElement.closest("[class]");
      return (owner ? name(owner) + " " : "") + name(el) + "(right=" + right(el) + "px)";
    });
  return {
    overflow,
    scrollWidth,
    innerWidth: window.innerWidth,
    widest: [...new Set(widest)].slice(0, 3),
    brokenImages: [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).length,
  };
})()`;
const LOOPBACK_HOSTS: readonly string[] = ["127.0.0.1", "localhost", "::1"];
const LOOPBACK_HOST_SET: ReadonlySet<string> = new Set(LOOPBACK_HOSTS);
const ALLOWED_BROWSER_DOMAINS = [
  ...LOOPBACK_HOSTS,
  "fonts.googleapis.com",
  "fonts.gstatic.com",
].join(",");
const HTML_EXTENSIONS: ReadonlySet<string> = new Set([".html", ".htm"]);
const LOOK_PAGE_HINT =
  "Look opens only your own pages: a loopback preview such as http://127.0.0.1:5173/ or an HTML file in your workspace such as out/index.html.";
const WORKSPACE_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self'; form-action 'self'; frame-ancestors 'none';";
const NOT_FOUND_ERRNO_CODES: readonly string[] = [
  "ENOENT",
  "ENOTDIR",
  "ELOOP",
  "EMLINK",
  "EISDIR",
];
const pendingInstalls = new Map<string, Promise<string | undefined>>();

function hostEnv(): NodeJS.ProcessEnv {
  return Reflect.get<NodeJS.Process, "env">(process, "env");
}

function stepArgs(step: LookStep): readonly string[] {
  switch (step.action) {
    case "fill":
    case "type":
    case "select":
      return [step.action, step.selector, step.value];
    case "drag":
      return ["drag", step.selector, step.target];
    case "press":
      return ["press", step.value];
    case "scroll":
      return [
        "scroll",
        step.direction,
        ...(step.px === undefined ? [] : [String(step.px)]),
      ];
    case "reload":
      return ["reload"];
    case "wait":
      return ["wait", "selector" in step ? step.selector : String(step.ms)];
    default:
      return [step.action, step.selector];
  }
}

// agent-browser keeps downloaded browsers under HOME; Builder's data folder outlives its container.
function browserHome(): string {
  const data = hostEnv()["BUILDER_DATA"];
  return data ? join(resolve(data), BROWSER) : homedir();
}

async function runInstall(
  cli: string,
  home: string,
): Promise<string | undefined> {
  await mkdir(home, { recursive: true });
  const child = Bun.spawn([cli, "install"], {
    env: { ...hostEnv(), HOME: home },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: INSTALL_TIMEOUT_MS,
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code === 0) return undefined;
  const reason =
    err.trim() || out.trim() || `It exited with code ${String(code)}.`;
  return `Could not install a browser for look:\n${reason}`;
}

/** Resolves to what went wrong, if anything. Concurrent calls for the same folder share one download; a failed one is cleared so a later call can try again. */
export function installBrowser(
  cli: string,
  home: string,
): Promise<string | undefined> {
  const existing = pendingInstalls.get(home);
  if (existing) return existing;
  async function install(): Promise<string | undefined> {
    try {
      return await runInstall(cli, home);
    } finally {
      pendingInstalls.delete(home);
    }
  }
  const task = install();
  pendingInstalls.set(home, task);
  return task;
}

function isInsideRoot(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}${sep}`);
}

function portOr(raw: string | undefined, fallback: number): number {
  const port = Number(raw);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : fallback;
}

function blockedLoopbackPorts(): Set<number> {
  const env = hostEnv();
  const serverPort = portOr(env["PORT"], 8100);
  const filesPort = portOr(env["FILES_PORT"], serverPort + 1);
  return new Set([8100, 8101, serverPort, filesPort]);
}

function validateLookUrl(url: URL): string | undefined {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return LOOK_PAGE_HINT;
  }
  const host = unwrapHostname(url.hostname);
  if (!host) return "The look URL must include a valid host.";
  if (!LOOPBACK_HOST_SET.has(host)) return LOOK_PAGE_HINT;
  const port =
    url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
  if (blockedLoopbackPorts().has(port)) {
    return `Port ${String(port)} on loopback is reserved for Builder and cannot be opened with look.`;
  }
  return undefined;
}

async function resolveLookPage(
  currentTarget: Target,
  raw: string,
  cwd: string,
): Promise<ResolvedLookPage> {
  const input = raw.trim();
  if (URL.canParse(input)) {
    const url = new URL(input);
    if (url.protocol === "http:" || url.protocol === "https:") {
      if (url.href.startsWith("-")) {
        return { ok: false, error: "The look URL must not start with '-'." };
      }
      const error = validateLookUrl(url);
      return error !== undefined
        ? { ok: false, error }
        : { ok: true, href: url.href };
    }
    return { ok: false, error: LOOK_PAGE_HINT };
  }
  const [path = ""] = input.split("#/", 1);
  const hash = input.slice(path.length);
  const host = currentTarget.hostPath(path, cwd);
  const root = await realpath(currentTarget.paths.workspace);
  let resolved: string;
  try {
    resolved = await realpath(host);
  } catch (cause) {
    if (isErrnoCode(cause, "ENOENT") || isErrnoCode(cause, "ENOTDIR")) {
      const routeHint = path.startsWith("/")
        ? ` For a running app route, pass the full preview URL (for example http://127.0.0.1:5173${path}).`
        : "";
      return {
        ok: false,
        error: `${raw} does not exist in your workspace.${routeHint}`,
      };
    }
    throw cause;
  }
  if (!isInsideRoot(resolved, root)) {
    return { ok: false, error: `${raw} is not in your workspace.` };
  }
  let info = await stat(resolved);
  if (info.isDirectory()) {
    try {
      resolved = await realpath(join(resolved, "index.html"));
    } catch (cause) {
      if (isErrnoCode(cause, "ENOENT") || isErrnoCode(cause, "ENOTDIR")) {
        return {
          ok: false,
          error: `${raw} has no index.html in your workspace.`,
        };
      }
      throw cause;
    }
    if (!isInsideRoot(resolved, root)) {
      return { ok: false, error: `${raw} is not in your workspace.` };
    }
    info = await stat(resolved);
  }
  if (!info.isFile() || !HTML_EXTENSIONS.has(extname(resolved).toLowerCase())) {
    return {
      ok: false,
      error: `${raw} is not an HTML file. Give an .html or .htm file in your workspace.`,
    };
  }
  return { ok: true, root, page: relative(root, resolved), hash };
}

function isNotFoundErrno(cause: unknown): boolean {
  return NOT_FOUND_ERRNO_CODES.some((code) => isErrnoCode(cause, code));
}

async function resolveContainedFile(
  canonicalRoot: string,
  decodedPath: string,
): Promise<string | undefined> {
  if (decodedPath.includes("\0")) return undefined;
  let current = canonicalRoot;
  let isDirectory = true;
  for (const segment of decodedPath.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") return undefined;
    const next = join(current, segment);
    let entry;
    try {
      entry = await lstat(next);
    } catch (cause) {
      if (isNotFoundErrno(cause)) return undefined;
      throw cause;
    }
    if (entry.isSymbolicLink()) return undefined;
    current = next;
    isDirectory = entry.isDirectory();
  }
  if (isDirectory) {
    const indexFile = join(current, "index.html");
    let entry;
    try {
      entry = await lstat(indexFile);
    } catch (cause) {
      if (isNotFoundErrno(cause)) return undefined;
      throw cause;
    }
    if (entry.isSymbolicLink() || !entry.isFile()) return undefined;
    current = indexFile;
  }
  return isInsideRoot(current, canonicalRoot) ? current : undefined;
}

/** Serves a workspace folder on loopback for host-side `look`, walking segments with `lstat` and opening files with `O_NOFOLLOW`. */
export function serveWorkspace(root: string): ReturnType<typeof Bun.serve> {
  const canonicalRoot = realpathSync(root);
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Method Not Allowed", {
          status: 405,
          headers: { allow: "GET, HEAD" },
        });
      }
      let decoded: string;
      try {
        decoded = decodeURIComponent(new URL(request.url).pathname);
      } catch {
        return new Response("Bad Request", { status: 400 });
      }
      const targetPath = await resolveContainedFile(canonicalRoot, decoded);
      if (targetPath === undefined) {
        return new Response("Not Found", { status: 404 });
      }
      let fh: FileHandle;
      try {
        fh = await open(targetPath, constants.O_RDONLY | constants.O_NOFOLLOW);
      } catch (cause) {
        if (isNotFoundErrno(cause)) {
          return new Response("Not Found", { status: 404 });
        }
        throw cause;
      }
      try {
        const info = await fh.stat();
        if (!info.isFile()) {
          return new Response("Not Found", { status: 404 });
        }
        const headers = {
          "content-security-policy": WORKSPACE_CSP,
          "x-content-type-options": "nosniff",
          "content-type": Bun.file(targetPath).type,
        };
        if (request.method === "HEAD") {
          return new Response(null, {
            headers: {
              ...headers,
              "content-length": String(info.size),
            },
          });
        }
        const body = await fh.readFile();
        return new Response(body, { headers });
      } finally {
        await fh.close();
      }
    },
  });
}

function parseTelemetry(raw: string): PageTelemetry | undefined {
  try {
    let parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "string") parsed = JSON.parse(parsed);
    const telemetry = PageTelemetrySchema(parsed);
    return telemetry instanceof type.errors ? undefined : telemetry;
  } catch {
    return undefined;
  }
}

async function awaitWithSignal<T>(
  task: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T> {
  if (!signal) return task;
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  let onAbort = () => {};
  const aborted = new Promise<never>((_, rejectPromise) => {
    onAbort = () => rejectPromise(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([task, aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

async function browser(
  dir: string,
  args: readonly string[],
  { signal, stdin }: { signal?: AbortSignal | undefined; stdin?: string } = {},
) {
  const child = Bun.spawn(
    [
      BROWSER_CLI,
      "--session",
      "look",
      "--allowed-domains",
      ALLOWED_BROWSER_DOMAINS,
      ...args,
    ],
    {
      env: {
        // agent-browser waits 25 seconds by default, nearly all of the shell's own 30.
        AGENT_BROWSER_DEFAULT_TIMEOUT: "5000",
        ...hostEnv(),
        HOME: browserHome(),
        AGENT_BROWSER_SOCKET_DIR: dir,
        // A page picks its download's name, so downloads stay apart from the daemon's own files.
        AGENT_BROWSER_DOWNLOAD_PATH: join(dir, "downloads"),
      },
      stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
      stdout: "pipe",
      stderr: "pipe",
      ...(signal ? { signal } : {}),
    },
  );
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  signal?.throwIfAborted();
  return { out: out.trim(), err: err.trim(), code };
}

/** Runs the commands in order and returns the first failure, after which nothing more runs. */
async function runBatch(
  dir: string,
  commands: readonly BatchCommand[],
  signal: AbortSignal | undefined,
): Promise<{ failure: string; error: string } | undefined> {
  const ran = await browser(dir, ["batch", "--bail", "--json"], {
    signal,
    stdin: JSON.stringify(commands.map(({ args }) => args)),
  });
  if (ran.code === 0) return undefined;
  const parsed = BatchResults(ran.out);
  const results = parsed instanceof type.errors ? [] : parsed;
  const failed = results.findIndex(({ success }) => !success);
  const error = results[failed]?.error ?? (ran.err || ran.out);
  const failure = commands[failed]?.failure;
  // agent-browser starts Chrome on the first command, so that command carries the start failure.
  const started = failure !== undefined && !/^(?:engine|driver)_/.test(error);
  return { failure: started ? failure : BROWSER_DOWN, error };
}

/** Replaces `saved`, a path inside `root`, in one step, so a failed or canceled save leaves the earlier picture whole. */
export async function publishScreenshot(
  shot: string,
  root: string,
  saved: string,
  signal?: AbortSignal,
): Promise<void> {
  await atInside(root, saved, true, async (at) => {
    const staged = join(dirname(at), `.look-${crypto.randomUUID()}.tmp`);
    try {
      await copyFile(shot, staged, constants.COPYFILE_EXCL);
      signal?.throwIfAborted();
      await rename(staged, at);
    } catch (cause) {
      await Promise.allSettled([rm(staged, { force: true })]);
      throw cause;
    }
  });
}

function formatLookResult(
  paths: readonly string[],
  stepCount: number,
  logged: string,
  errors: string,
  telemetry: PageTelemetry | undefined,
): ToolResult {
  const saved = paths.join(", ");
  const widest = telemetry?.widest.length
    ? `; widest: ${telemetry.widest.join(", ")}`
    : "";
  const summary = telemetry
    ? `Page: overflow=${telemetry.overflow ? `yes (${String(telemetry.scrollWidth)}>${String(telemetry.innerWidth)}px${widest})` : "no"}, brokenImages=${String(telemetry.brokenImages)}`
    : undefined;
  const content = [
    `Saved ${saved}`,
    ...(stepCount > 0 ? [`Steps: ${String(stepCount)} completed`] : []),
    ...(summary ? [summary] : []),
    `Console:\n${logged || "(nothing)"}`,
    `Errors:\n${errors || "(none)"}`,
    `To see the ${paths.length > 1 ? "pictures" : "picture"}, pass ${paths.length > 1 ? JSON.stringify(paths) : saved} in shell's show input, in the same or next call. No empty command is needed.`,
  ].join("\n\n");
  return {
    content,
    data: {
      ...(paths.length > 1 ? { paths } : { path: saved }),
      console: logged,
      errors,
      ...(stepCount > 0 ? { steps: stepCount } : {}),
      ...(telemetry ? { telemetry } : {}),
    },
  };
}

/** Opens the page in a browser of its own, runs optional interaction steps, saves every capture and reads what the page logged. */
async function look(
  url: string,
  { currentTarget, cwd, captures, size, scheme, steps, signal }: LookOptions,
): Promise<ToolResult> {
  // Unix socket paths cap at 103 bytes on macOS, where the default temp folder is already long.
  const dir = await mkdtemp("/tmp/ab-");
  const shotPath = (index: number) => join(dir, `${String(index)}.png`);
  const commands: BatchCommand[] = [];
  if (size)
    commands.push({
      args: ["set", "viewport", String(size[0]), String(size[1])],
      failure: "Could not set the window size",
    });
  if (scheme)
    commands.push({
      args: ["set", "media", scheme],
      failure: "Could not set color scheme",
    });
  commands.push({ args: ["open", url], failure: `Could not open ${url}` });
  for (const [index, step] of steps.entries())
    commands.push({
      args: stepArgs(step),
      failure: `Step ${String(index + 1)} (${step.action}) failed`,
    });
  for (const [index, { hash }] of captures.entries()) {
    const failure = "Could not take the screenshot";
    if (hash)
      commands.push({ args: ["open", new URL(hash, url).href], failure });
    commands.push({ args: ["screenshot", shotPath(index)], failure });
  }
  try {
    let failed = await runBatch(dir, commands, signal);
    if (
      failed?.error.startsWith("engine_not_installed") &&
      !hostEnv()["AGENT_BROWSER_EXECUTABLE_PATH"]
    ) {
      const installError = await awaitWithSignal(
        installBrowser(BROWSER_CLI, browserHome()),
        signal,
      );
      if (installError !== undefined)
        return { content: `${BROWSER_DOWN}:\n${installError}`, isError: true };
      failed = await runBatch(dir, commands, signal);
    }
    if (failed)
      return { content: `${failed.failure}:\n${failed.error}`, isError: true };
    const [logged, errors, evaluated] = await Promise.all([
      browser(dir, ["console"], { signal }),
      browser(dir, ["errors"], { signal }),
      browser(dir, ["eval", TELEMETRY_JS], { signal }),
    ]);
    for (const [index, { out }] of captures.entries()) {
      // The steps may have run for minutes, long enough to swap a checked folder for a link.
      const output = await resolveLookOutput(currentTarget, out, cwd);
      if (!output.ok) return { content: output.error, isError: true };
      await publishScreenshot(
        shotPath(index),
        output.root,
        output.real,
        signal,
      );
    }
    const telemetry =
      evaluated.code === 0 ? parseTelemetry(evaluated.out) : undefined;
    return formatLookResult(
      captures.map((capture) => capture.saved),
      steps.length,
      logged.out,
      errors.out,
      telemetry,
    );
  } finally {
    // Cleanup runs without the signal, so a canceled call still closes its browser, and a failed
    // cleanup never replaces the result or error on its way out.
    await Promise.allSettled([browser(dir, ["close"])]);
    await Promise.allSettled([rm(dir, { recursive: true, force: true })]);
  }
}

async function resolveLookOutput(
  currentTarget: Target,
  rawOut: string | undefined,
  cwd: string,
): Promise<
  | { ok: true; saved: string; root: string; real: string }
  | { ok: false; error: string }
> {
  const out = rawOut?.trim() ? rawOut : DEFAULT_OUT;
  if (out.startsWith("-"))
    return { ok: false, error: "The output path must not start with '-'." };
  const saved = currentTarget.hostPath(out, cwd);
  if (saved.startsWith("-"))
    return { ok: false, error: "The output path must not start with '-'." };
  // The screenshot is written as the host, so a link the model made must not lead it out of the workspace.
  const root = await realpath(currentTarget.paths.workspace);
  let folder = "";
  let dir = dirname(saved);
  try {
    while (dirname(dir) !== dir && !lstatSync(dir, { throwIfNoEntry: false }))
      dir = dirname(dir);
    folder = await realpath(dir);
  } catch (cause) {
    if (!isNotFoundErrno(cause)) throw cause;
  }
  if (
    !isInsideRoot(folder, root) ||
    !(await stat(folder)).isDirectory() ||
    lstatSync(saved, { throwIfNoEntry: false })?.isFile() === false
  ) {
    return { ok: false, error: `${out} is not a file in your own workspace.` };
  }
  return { ok: true, saved, root, real: join(folder, relative(dir, saved)) };
}

/** `target` is read at call time: a command list is made before the target it serves. */
export function lookCommand(target: () => Target): HostTool {
  return {
    name: "look",
    description:
      "Your way to see a web page, a running preview or an HTML file you wrote: a browser cannot start inside your sandbox, so look opens the page in one on the host, saves a screenshot into your workspace and prints the page's console messages and errors. To see the picture, pass the saved file in shell's show input, in the same or next call. No empty command is needed. The first look may download a browser, so give that shell call timeout_seconds 600.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description:
            "A loopback preview address such as http://127.0.0.1:5173/, or an HTML file or folder in your workspace such as out/index.html.",
        },
        out: {
          type: "string",
          description: `Where to save the PNG, in your workspace. Default ${DEFAULT_OUT}.`,
        },
        width: {
          type: "number",
          description:
            "Window width in pixels, such as 390 for a phone. Give it with height.",
        },
        height: {
          type: "number",
          description:
            "Window height in pixels, such as 844 for a phone. Give it with width.",
        },
        scheme: {
          type: "string",
          enum: ["dark", "light"],
          description: "Color scheme preference: dark or light.",
        },
        steps: {
          type: "array",
          description:
            'DOM interaction steps to run after opening the page and before taking the screenshot, as a JSON array such as [{"action":"fill","selector":"#email","value":"ada@example.com"},{"action":"press","value":"Enter"}].',
          items: {
            type: "object",
            ...LookStep.toJsonSchema({ dialect: null }),
          },
        },
        shots: {
          type: "array",
          description:
            'Up to 32 hash routes of the page to save in one call, in place of out, as a JSON array of {"hash":"#/settings","out":"settings.png"}. Steps run once, before the first shot.',
          items: { type: "object" },
        },
      },
      required: ["url"],
    },
    async run(input, call) {
      const parsed = LookCall(input);
      if (parsed instanceof type.errors)
        return { content: parsed.summary, isError: true };
      if (parsed.url.trim().startsWith("-"))
        return {
          content: "The look URL must not start with '-'.",
          isError: true,
        };
      const currentTarget = target();
      const page = await resolveLookPage(currentTarget, parsed.url, call.cwd);
      if (!page.ok) return { content: page.error, isError: true };
      if (parsed.shots && parsed.out !== undefined)
        return { content: "Give either --out or --shots.", isError: true };
      const captures: Capture[] = [];
      const shots = parsed.shots ?? [{ hash: "", out: parsed.out }];
      for (const { hash, out } of shots) {
        const resolved = await resolveLookOutput(currentTarget, out, call.cwd);
        if (!resolved.ok) return { content: resolved.error, isError: true };
        if (captures.some(({ saved }) => saved === resolved.saved))
          return { content: `Two shots save to ${out}.`, isError: true };
        captures.push({ hash, out, saved: resolved.saved });
      }
      if ((parsed.width === undefined) !== (parsed.height === undefined))
        return {
          content: "Give both --width and --height together.",
          isError: true,
        };
      const size =
        parsed.width !== undefined && parsed.height !== undefined
          ? ([parsed.width, parsed.height] as const)
          : undefined;
      const options: LookOptions = {
        currentTarget,
        cwd: call.cwd,
        captures,
        size,
        scheme: parsed.scheme,
        steps: parsed.steps ?? [],
        signal: call.signal,
      };
      if ("href" in page) return look(page.href, options);
      const server = serveWorkspace(page.root);
      try {
        const encodedPath = page.page
          .split("/")
          .map(encodeURIComponent)
          .join("/");
        const href = `http://127.0.0.1:${String(server.port)}/${encodedPath}${page.hash}`;
        return await look(href, options);
      } finally {
        await server.stop(true);
      }
    },
  };
}
