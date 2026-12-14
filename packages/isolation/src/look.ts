import { lookup } from "node:dns/promises";
import { lstatSync } from "node:fs";
import { mkdir, realpath } from "node:fs/promises";
import { BlockList, isIP } from "node:net";
import { dirname } from "node:path";
import { type } from "arktype";
import type { Target } from "./target.ts";
import type { HostTool, ToolResult } from "./tools.ts";

type PageTelemetry = typeof PageTelemetrySchema.infer;

const PageTelemetrySchema = type({
  overflow: "boolean",
  scrollWidth: "number",
  innerWidth: "number",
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

export const LookCall = type({
  url: "string > 0",
  "out?": "string",
  "width?": "number > 0",
  "height?": "number > 0",
  "scheme?": "'dark' | 'light'",
  "steps?": LookStep.array(),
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
      return "selector" in step ? ["wait", step.selector] : ["wait", String(Math.round(step.ms))];
  }
}

const BROWSER = "agent-browser";
// .scratch is left out of saved code, so a default shot never lands in the person's app.
const DEFAULT_OUT = ".scratch/look.png";
const TELEMETRY_JS =
  "({overflow:document.documentElement.scrollWidth>window.innerWidth,scrollWidth:document.documentElement.scrollWidth,innerWidth:window.innerWidth,brokenImages:Array.from(document.images).filter(i=>!i.complete||i.naturalWidth===0).length})";
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "::1"]);

const BLOCKED_IPS = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  BLOCKED_IPS.addSubnet(address, prefix, "ipv4");
}
for (const [address, prefix] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  BLOCKED_IPS.addSubnet(address, prefix, "ipv6");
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

function unwrapHostname(hostname: string): string {
  const lowered = hostname.trim().toLowerCase().replace(/\.+$/, "");
  return lowered.startsWith("[") && lowered.endsWith("]") ? lowered.slice(1, -1) : lowered;
}

function isBlockedIp(address: string): boolean {
  const withoutZone = unwrapHostname(address).split("%")[0] ?? "";
  const version = isIP(withoutZone);
  if (version === 4) return BLOCKED_IPS.check(withoutZone, "ipv4");
  if (version === 6) return BLOCKED_IPS.check(withoutZone, "ipv6");
  return false;
}

async function validateLookUrl(url: URL): Promise<string | undefined> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "Give the page's http or https address: builder look <url>.";
  }
  const host = unwrapHostname(url.hostname);
  if (!host) return "The look URL must include a valid host.";
  if (LOOPBACK_HOSTS.has(host)) {
    const port = url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
    if (blockedLoopbackPorts().has(port)) {
      return `Port ${String(port)} on loopback is reserved for Builder and cannot be opened with look.`;
    }
    return undefined;
  }
  if (url.protocol !== "https:") {
    return "Non-loopback look URLs must use https://.";
  }
  if (host.endsWith(".localhost")) {
    return "Non-loopback look URLs cannot target localhost domains.";
  }
  if (isIP(host) !== 0) {
    return isBlockedIp(host) ? "Look cannot open private, loopback, link-local, or metadata addresses." : undefined;
  }
  let resolved: { address: string }[];
  try {
    resolved = await lookup(host, { all: true });
  } catch {
    return `Could not resolve host "${url.hostname}".`;
  }
  if (resolved.length === 0) return `Could not resolve host "${url.hostname}".`;
  if (resolved.some((record) => isBlockedIp(record.address))) {
    return `Host "${url.hostname}" resolves to a private, loopback, link-local, or metadata address.`;
  }
  return undefined;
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

async function browser(session: string, args: readonly string[]) {
  const child = Bun.spawn([BROWSER, "--session", session, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { out: out.trim(), err: err.trim(), code };
}

async function runSteps(session: string, steps: readonly LookStep[]): Promise<ToolResult | undefined> {
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    if (!step) continue;
    const ran = await browser(session, stepArgs(step));
    if (ran.code !== 0) {
      return { content: `Step ${String(index + 1)} (${step.action}) failed:\n${ran.err || ran.out}`, isError: true };
    }
  }
  return undefined;
}

function formatLookResult(
  saved: string,
  stepCount: number,
  logged: string,
  errors: string,
  telemetry: PageTelemetry | undefined,
): ToolResult {
  const summary = telemetry
    ? `Page: overflow=${telemetry.overflow ? `yes (${String(telemetry.scrollWidth)}>${String(telemetry.innerWidth)}px)` : "no"}, brokenImages=${String(telemetry.brokenImages)}`
    : undefined;
  const content = [
    `Saved ${saved}`,
    ...(stepCount > 0 ? [`Steps: ${String(stepCount)} completed`] : []),
    ...(summary ? [summary] : []),
    `Console:\n${logged || "(nothing)"}`,
    `Errors:\n${errors || "(none)"}`,
    `To see the picture, pass ${saved} in the show input of your next shell call.`,
  ].join("\n\n");
  return {
    content,
    data: {
      path: saved,
      console: logged,
      errors,
      ...(stepCount > 0 ? { steps: stepCount } : {}),
      ...(telemetry ? { telemetry } : {}),
    },
  };
}

/** Opens the page in a browser of its own, runs optional interaction steps, saves a screenshot at `saved` and reads what the page logged. */
async function look(
  url: string,
  saved: string,
  size: readonly [number, number] | undefined,
  scheme: "dark" | "light" | undefined,
  steps: readonly LookStep[],
): Promise<ToolResult> {
  const session = `look-${crypto.randomUUID()}`;
  try {
    if (size) {
      const sized = await browser(session, ["set", "viewport", String(size[0]), String(size[1])]);
      if (sized.code !== 0) return { content: `Could not set the window size:\n${sized.err || sized.out}`, isError: true };
    }
    if (scheme) {
      const media = await browser(session, ["set", "media", scheme]);
      if (media.code !== 0) return { content: `Could not set color scheme:\n${media.err || media.out}`, isError: true };
    }
    const opened = await browser(session, ["open", url]);
    if (opened.code !== 0) return { content: `Could not open ${url}:\n${opened.err || opened.out}`, isError: true };
    const stepFailure = await runSteps(session, steps);
    if (stepFailure) return stepFailure;
    const shot = await browser(session, ["screenshot", saved]);
    if (shot.code !== 0) return { content: `Could not take the screenshot:\n${shot.err || shot.out}`, isError: true };
    const [logged, errors, evaluated] = await Promise.all([
      browser(session, ["console"]),
      browser(session, ["errors"]),
      browser(session, ["eval", TELEMETRY_JS]),
    ]);
    const telemetry = evaluated.code === 0 ? parseTelemetry(evaluated.out) : undefined;
    return formatLookResult(saved, steps.length, logged.out, errors.out, telemetry);
  } finally {
    await browser(session, ["close"]);
  }
}

async function resolveLookOutput(
  currentTarget: Target,
  rawOut: string | undefined,
  cwd: string,
): Promise<{ ok: true; saved: string } | { ok: false; error: string }> {
  const given = rawOut !== undefined && rawOut.trim() !== "" ? rawOut : undefined;
  const out = given ?? DEFAULT_OUT;
  if (out.startsWith("-")) return { ok: false, error: "The output path must not start with '-'." };
  const saved = currentTarget.hostPath(out, cwd);
  if (saved.startsWith("-")) return { ok: false, error: "The output path must not start with '-'." };
  if (!given) await mkdir(dirname(saved), { recursive: true });
  // The browser writes as the host, so a link the model made must not lead it out of the workspace.
  const root = await realpath(currentTarget.paths.workspace);
  const folder = await realpath(dirname(saved));
  if ((folder !== root && !folder.startsWith(`${root}/`)) || lstatSync(saved, { throwIfNoEntry: false })?.isSymbolicLink()) {
    return { ok: false, error: `${out} is not a file in your own workspace.` };
  }
  return { ok: true, saved };
}

/** `target` is read at call time: a command list is made before the target it serves. */
export function lookCommand(target: () => Target): HostTool {
  return {
    name: "look",
    description:
      "Your way to see a web page, such as a running app or a saved design: a browser cannot start inside your sandbox, so look opens the page in one on the host, saves a screenshot into your workspace and prints the page's console messages and errors. Pass the saved file in shell's show input to see the picture.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The page's http or https address, such as http://127.0.0.1:5173/." },
        out: { type: "string", description: `Where to save the PNG, in your workspace. Default ${DEFAULT_OUT}.` },
        width: { type: "number", description: "Window width in pixels, such as 390 for a phone. Give it with height." },
        height: { type: "number", description: "Window height in pixels, such as 844 for a phone. Give it with width." },
        scheme: { type: "string", enum: ["dark", "light"], description: "Color scheme preference: dark or light." },
        steps: {
          type: "array",
          description:
            'Optional interaction steps to run after opening the page and before taking the screenshot, as a JSON array of {"action":"click","selector":"..."}, {"action":"fill","selector":"...","value":"..."}, {"action":"press","value":"Enter"}, or {"action":"wait","selector":"..."} / {"action":"wait","ms":500}.',
          items: {
            type: "object",
            properties: {
              action: { type: "string", enum: ["click", "fill", "press", "wait"] },
              selector: { type: "string" },
              value: { type: "string" },
              ms: { type: "number" },
            },
            required: ["action"],
          },
        },
      },
      required: ["url"],
    },
    async run(input, call) {
      const parsed = LookCall(input);
      if (parsed instanceof type.errors) return { content: parsed.summary, isError: true };
      if (parsed.url.trim().startsWith("-")) return { content: "The look URL must not start with '-'.", isError: true };
      const url = URL.canParse(parsed.url) ? new URL(parsed.url) : undefined;
      if (!url || url.href.startsWith("-"))
        return { content: "Give the page's http or https address: builder look <url>.", isError: true };
      const urlError = await validateLookUrl(url);
      if (urlError !== undefined) return { content: urlError, isError: true };
      const steps = parsed.steps ?? [];
      const stepFlagError = validateStepFlags(steps);
      if (stepFlagError !== undefined) return { content: stepFlagError, isError: true };
      const resolved = await resolveLookOutput(target(), parsed.out, call.cwd);
      if (!resolved.ok) return { content: resolved.error, isError: true };
      if ((parsed.width === undefined) !== (parsed.height === undefined))
        return { content: "Give both --width and --height together.", isError: true };
      const size = parsed.width !== undefined && parsed.height !== undefined ? ([parsed.width, parsed.height] as const) : undefined;
      return look(url.href, resolved.saved, size, parsed.scheme, steps);
    },
  };
}
