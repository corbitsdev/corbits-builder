import { constants, lstatSync, realpathSync } from "node:fs";
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  realpath,
  stat,
} from "node:fs/promises";
import { dirname, extname, join, relative } from "node:path";
import { type } from "arktype";
import { unwrapHostname } from "./private-ip.ts";
import { isErrnoCode, type Target } from "./target.ts";
import type { HostTool, ToolResult } from "./tools.ts";

type PageTelemetry = typeof PageTelemetrySchema.infer;

const PageTelemetrySchema = type({
  overflow: "boolean",
  scrollWidth: "number",
  innerWidth: "number",
  widest: "string[]",
  brokenImages: "number",
});

export const LookStep = type({
  action: "'click'",
  selector: "string > 0",
})
  .or({
    action: "'fill'",
    selector: "string > 0",
    value: "string",
  })
  .or({
    action: "'press'",
    value: "string > 0",
  })
  .or({
    action: "'wait'",
    selector: "string > 0",
  })
  .or({
    action: "'wait'",
    ms: "0 < number <= 30000",
  });

export type LookStep = typeof LookStep.infer;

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

/** Translates a validated interaction step into agent-browser CLI arguments. */
export function stepArgs(step: LookStep): readonly string[] {
  switch (step.action) {
    case "click":
      return ["click", step.selector];
    case "fill":
      return ["fill", step.selector, step.value];
    case "press":
      return ["press", step.value];
    case "wait":
      return "selector" in step
        ? ["wait", step.selector]
        : ["wait", String(Math.round(step.ms))];
  }
}

const BROWSER = "agent-browser";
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
const ALLOWED_BROWSER_DOMAINS = LOOPBACK_HOSTS.join(",");
const HTML_EXTENSIONS: ReadonlySet<string> = new Set([".html", ".htm"]);
const LOOK_PAGE_HINT =
  "Look opens only your own pages: a loopback preview such as http://127.0.0.1:5173/ or an HTML file in your workspace such as out/index.html.";
const WORKSPACE_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none';";
const NOT_FOUND_ERRNO_CODES: readonly string[] = [
  "ENOENT",
  "ENOTDIR",
  "ELOOP",
  "EMLINK",
  "EISDIR",
];

function isInsideRoot(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

function blockedLoopbackPorts(): Set<number> {
  const blocked = new Set<number>([8100, 8101]);
  const runtimeEnv = Reflect.get<NodeJS.Process, "env">(process, "env");
  for (const raw of [runtimeEnv["PORT"], runtimeEnv["FILES_PORT"]]) {
    if (raw === undefined || raw.trim() === "") continue;
    const port = Number(raw);
    if (Number.isInteger(port) && port > 0 && port <= 65535) blocked.add(port);
  }
  return blocked;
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

type ResolvedLookPage =
  | { ok: true; href: string }
  | { ok: true; root: string; page: string; hash: string }
  | { ok: false; error: string };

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

function validateStepFlags(steps: readonly LookStep[]): string | undefined {
  for (const step of steps) {
    if ("selector" in step && step.selector.startsWith("-")) {
      return "Step selector must not start with '-'.";
    }
    if ("value" in step && step.value.startsWith("-")) {
      return "Step value must not start with '-'.";
    }
  }
  return undefined;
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

async function browser(
  session: string,
  args: readonly string[],
  stdin?: string,
) {
  const child = Bun.spawn(
    [
      BROWSER,
      "--session",
      session,
      "--allowed-domains",
      ALLOWED_BROWSER_DOMAINS,
      ...args,
    ],
    {
      stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out: out.trim(), err: err.trim(), code };
}

async function runSteps(
  session: string,
  steps: readonly LookStep[],
): Promise<ToolResult | undefined> {
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    if (!step) continue;
    const ran = await browser(session, stepArgs(step));
    if (ran.code !== 0) {
      return {
        content: `Step ${String(index + 1)} (${step.action}) failed:\n${ran.err || ran.out}`,
        isError: true,
      };
    }
  }
  return undefined;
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

/** Opens the page in a browser of its own, runs optional interaction steps, saves every capture in one batch and reads what the page logged. */
async function look(
  url: string,
  captures: readonly { hash: string; saved: string }[],
  size: readonly [number, number] | undefined,
  scheme: "dark" | "light" | undefined,
  steps: readonly LookStep[],
): Promise<ToolResult> {
  const session = `look-${crypto.randomUUID()}`;
  try {
    if (size) {
      const sized = await browser(session, [
        "set",
        "viewport",
        String(size[0]),
        String(size[1]),
      ]);
      if (sized.code !== 0)
        return {
          content: `Could not set the window size:\n${sized.err || sized.out}`,
          isError: true,
        };
    }
    if (scheme) {
      const media = await browser(session, ["set", "media", scheme]);
      if (media.code !== 0)
        return {
          content: `Could not set color scheme:\n${media.err || media.out}`,
          isError: true,
        };
    }
    const opened = await browser(session, ["open", url]);
    if (opened.code !== 0)
      return {
        content: `Could not open ${url}:\n${opened.err || opened.out}`,
        isError: true,
      };
    const stepFailure = await runSteps(session, steps);
    if (stepFailure) return stepFailure;
    const commands = captures.flatMap(({ hash, saved }) => [
      ...(hash ? [["open", new URL(hash, url).href]] : []),
      ["screenshot", saved],
    ]);
    const shot = await browser(
      session,
      ["batch", "--bail"],
      JSON.stringify(commands),
    );
    if (shot.code !== 0)
      return {
        content: `Could not take the screenshot:\n${shot.err || shot.out}`,
        isError: true,
      };
    const [logged, errors, evaluated] = await Promise.all([
      browser(session, ["console"]),
      browser(session, ["errors"]),
      browser(session, ["eval", TELEMETRY_JS]),
    ]);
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
    await browser(session, ["close"]);
  }
}

async function resolveLookOutput(
  currentTarget: Target,
  rawOut: string | undefined,
  cwd: string,
): Promise<{ ok: true; saved: string } | { ok: false; error: string }> {
  const out = rawOut?.trim() ? rawOut : DEFAULT_OUT;
  if (out.startsWith("-"))
    return { ok: false, error: "The output path must not start with '-'." };
  const saved = currentTarget.hostPath(out, cwd);
  if (saved.startsWith("-"))
    return { ok: false, error: "The output path must not start with '-'." };
  // The browser writes as the host, so a link the model made must not lead it out of the workspace.
  const root = await realpath(currentTarget.paths.workspace);
  let folder = "";
  try {
    let dir = dirname(saved);
    while (dirname(dir) !== dir && !lstatSync(dir, { throwIfNoEntry: false }))
      dir = dirname(dir);
    folder = await realpath(dir);
  } catch (cause) {
    if (!isNotFoundErrno(cause)) throw cause;
  }
  if (
    !isInsideRoot(folder, root) ||
    !(await stat(folder)).isDirectory() ||
    lstatSync(saved, { throwIfNoEntry: false })?.isSymbolicLink()
  ) {
    return { ok: false, error: `${out} is not a file in your own workspace.` };
  }
  await mkdir(dirname(saved), { recursive: true });
  return { ok: true, saved };
}

/** `target` is read at call time: a command list is made before the target it serves. */
export function lookCommand(target: () => Target): HostTool {
  return {
    name: "look",
    description:
      "Your way to see a web page, a running preview or an HTML file you wrote: a browser cannot start inside your sandbox, so look opens the page in one on the host, saves a screenshot into your workspace and prints the page's console messages and errors. To see the picture, pass the saved file in shell's show input, in the same or next call. No empty command is needed.",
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
            'Optional interaction steps to run after opening the page and before taking the screenshot, as a JSON array of {"action":"click","selector":"..."}, {"action":"fill","selector":"...","value":"..."}, {"action":"press","value":"Enter"}, or {"action":"wait","selector":"..."} / {"action":"wait","ms":500}.',
          items: {
            type: "object",
            properties: {
              action: {
                type: "string",
                enum: ["click", "fill", "press", "wait"],
              },
              selector: { type: "string" },
              value: { type: "string" },
              ms: { type: "number" },
            },
            required: ["action"],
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
      const steps = parsed.steps ?? [];
      const stepFlagError = validateStepFlags(steps);
      if (stepFlagError !== undefined)
        return { content: stepFlagError, isError: true };
      if (parsed.shots && parsed.out !== undefined)
        return { content: "Give either --out or --shots.", isError: true };
      const captures: { hash: string; saved: string }[] = [];
      const shots = parsed.shots ?? [{ hash: "", out: parsed.out }];
      for (const { hash, out } of shots) {
        const resolved = await resolveLookOutput(currentTarget, out, call.cwd);
        if (!resolved.ok) return { content: resolved.error, isError: true };
        if (captures.some(({ saved }) => saved === resolved.saved))
          return { content: `Two shots save to ${out}.`, isError: true };
        captures.push({ hash, saved: resolved.saved });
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
      if ("href" in page) {
        return look(page.href, captures, size, parsed.scheme, steps);
      }
      const server = serveWorkspace(page.root);
      try {
        const encodedPath = page.page
          .split("/")
          .map(encodeURIComponent)
          .join("/");
        const href = `http://127.0.0.1:${String(server.port)}/${encodedPath}${page.hash}`;
        return await look(href, captures, size, parsed.scheme, steps);
      } finally {
        await server.stop(true);
      }
    },
  };
}
