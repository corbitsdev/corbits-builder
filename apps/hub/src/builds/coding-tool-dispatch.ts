// The tools an agent working in a workspace is given, as plugin tools the worker runs. Each finds
// its slot's open session by the workspace folder in its context, and runs what the model directs
// in that slot's sandbox.
import { readFile, realpath } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { type } from "arktype";
import { getLogger } from "@corbits-builder/log";
import { hasCode } from "@corbits-builder/plugin";
import type {
  PluginTool,
  ToolContext,
  ToolResult,
} from "@corbits-builder/plugin/tools";
import {
  PACKAGE_INSTALL_TOOL,
  PackageInstallInput,
  PLANNED_INSTALL_TOOL,
  WorkspacePath,
} from "@corbits-builder/schemas/package-install";
import {
  isSavedResultUri,
  isShellOutputKey,
  savedResultKey,
} from "@corbits-builder/schemas/saved-result";
import { checkDesignDefinition } from "../config/design.ts";
import { createSerialQueue } from "../lib/serial-queue.ts";
import { errorCode, requestErrorMetadata } from "../request-error.ts";
import { EDIT } from "./workspace-versions.ts";
import {
  APP_STATUS_DESCRIPTION,
  APP_STATUS_TOOL,
  AppStatusInput,
  shellDescription,
  startedRun,
  WORKSPACE_TOOLS,
  type WorkspaceToolName,
} from "./coding-tools.ts";
import { CHECK_DESIGN_TOOL, touchesDesigns } from "./design-submission.ts";
import { undeclaredImports } from "./import-scan.ts";
import {
  createPackageGate,
  installedPackages,
  packageInstallDefinitions,
} from "./package-install.ts";
import { spillDirectory, type DevApp, type Running } from "./posix-sandbox.ts";
import type { Sandbox } from "./sandbox-client.ts";
import { syncDesignScreensOnDisk, withoutSplicedScreens } from "./starter.ts";
import type { ToolCall, ToolCallResult, ToolRunner } from "./tool-call.ts";
import { createTypeProbeBatcher, typeProbeBatch } from "./type-probe.ts";
import type {
  WorkspacePolicy,
  WorkspaceSession,
} from "./workspace-lifecycle.ts";
import {
  appCheckDetail,
  CHECKS_FILE,
  CHECKS_FIXED,
  designPath,
  fileCheckedApp,
  loadedByApp,
  meant,
  outsideWorkspace,
  toolSucceeded,
  workspacePath,
} from "./workspace-paths.ts";

const log = getLogger(["corbits-builder", "hub", "coding-tools"]);

// A lone `&` (not `&&`, `2>&1`, `<&0`, `<&-` or `&>`), nohup, disown, and setsid background a command and hang.
const BACKGROUND =
  /(?<![&|>])&(?!&|>)(?!(?<=<&)[0-9-])|\b(nohup|disown|setsid)\b/;
// Matches quoted strings, comments, or quoted heredoc openers (`<<'EOF'`, `<<"EOF"`, `<<-'EOF'`,
// `<<-"EOF"`), skipping `<<<` here-strings, unquoted `<<EOF`, and partial delimiters like `<<'E'OF`.
const QUOTED_HEREDOC =
  /'[^']*'|"(?:\\.|[^"\\])*"|(?:^|[\s;|&()])#[^\n]*|(?<!<)<<(-?)[ \t]*(?:'([^'\r\n]+)'|"([^"\\\r\n]+)")(?=$|[\s;|&()<>])|(?<!<)<<(-?)[ \t]*[^'"\s<]/g;
const SAVED_KEY = /^[A-Za-z0-9._-]+$/;

const WRITES = new Set(["write_file", "edit_file"]);
const DESIGNER_TOOLS = new Set([
  "read_file",
  "write_file",
  "edit_file",
  "grep",
]);
const INSTALLS = new Set([PACKAGE_INSTALL_TOOL, PLANNED_INSTALL_TOOL]);
const REPORTING = new Set([...WRITES, ...INSTALLS]);
const VERSIONED = new Set([
  ...WRITES,
  "run_shell",
  APP_STATUS_TOOL,
  ...INSTALLS,
]);

const READY_MS = 60_000;
const READY_POLL_MS = 250;

/** Where the coding tools find the open session of a workspace folder. */
export type CodingWorkspaces = {
  session(directory: string): WorkspaceSession | undefined;
};

// Strips literal quoted-heredoc bodies before quote stripping so file content never triggers the background check.
function stripQuotedHeredocs(command: string): string {
  const lines = command.split("\n");
  const kept: string[] = [];
  const pending: { delimiter: string; stripTabs: boolean }[] = [];
  let buffered: string[] = [];
  for (const line of lines) {
    const active = pending[0];
    if (active !== undefined) {
      let candidate = line;
      if (active.stripTabs) candidate = candidate.replace(/^\t+/, "");
      if (candidate === active.delimiter) {
        pending.shift();
        buffered = [];
      } else {
        buffered.push(line);
      }
      continue;
    }
    kept.push(line);
    // Line continuations delay heredoc bodies until after the logical command ends; stay fail-closed.
    if (line.endsWith("\\")) continue;
    const found: { delimiter: string; stripTabs: boolean }[] = [];
    let hasUnquoted = false;
    for (const match of line.matchAll(QUOTED_HEREDOC)) {
      if (match[4] !== undefined) {
        hasUnquoted = true;
        break;
      }
      const delimiter = match[2] ?? match[3];
      if (delimiter !== undefined) {
        found.push({ delimiter, stripTabs: match[1] === "-" });
      }
    }
    if (!hasUnquoted) pending.push(...found);
  }
  // An unclosed heredoc (e.g., from an unclosed quote) fails closed so trailing commands stay scanned.
  if (pending.length > 0) kept.push(...buffered);
  return kept.join("\n");
}

export function runsInBackground(command: string): boolean {
  return BACKGROUND.test(
    stripQuotedHeredocs(command).replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, "''"),
  );
}

async function startUntilReady(
  sandbox: Sandbox,
  next: Running | undefined,
  signal: AbortSignal,
): Promise<DevApp> {
  let app = await sandbox.app(next);
  const deadline = Date.now() + READY_MS;
  while (app.running && !app.ready && Date.now() < deadline) {
    signal.throwIfAborted();
    await Bun.sleep(READY_POLL_MS);
    app = (await sandbox.appState()) ?? app;
  }
  return app;
}

function resolveNextRun(
  input: typeof AppStatusInput.infer,
  declared: Running | undefined,
  running: boolean,
): Running | undefined {
  if (input.command === undefined) {
    if (running) return undefined;
    return declared;
  }
  if (
    input.command === declared?.run.command &&
    (input.port === undefined || input.port === declared.run.port)
  ) {
    return declared;
  }
  return {
    run: startedRun(input.command, input, declared?.run),
    page: false,
  };
}

const failure = (call: ToolCall, content: string): ToolCallResult => ({
  callId: call.id,
  content,
  isError: true,
});

/**
 * One session's dispatch: the gate, the batches and the queues its calls share. A session belongs
 * to one run of one agent, so this is that agent's state for the run.
 */
function createDispatch(
  session: WorkspaceSession,
  policy: WorkspacePolicy,
  hub: ToolContext["hub"],
) {
  const design = policy.workspace.kind === "design";
  const packageInstall =
    policy.workspace.kind === "app"
      ? policy.workspace.packageInstall
      : undefined;
  const offered = (name: string) => !design || DESIGNER_TOOLS.has(name);
  const passedCheck = (call: ToolCall, result: ToolCallResult) =>
    appCheckDetail(call, result)?.checkPassed === true;
  const real = () => realpath(session.directory);

  async function readSaved(
    call: ToolCall,
    path: string,
  ): Promise<ToolCallResult> {
    const key = savedResultKey(path) ?? "";
    if (!SAVED_KEY.test(key))
      return failure(call, `saved_result_not_found: ${path}`);
    let text: string | undefined;
    if (isShellOutputKey(key)) {
      try {
        text = await readFile(join(spillDirectory(await real()), key), "utf8");
      } catch (error) {
        if (!(hasCode(error) && error.code === "ENOENT")) throw error;
      }
    } else text = await hub.savedResult(key);
    if (text === undefined)
      return failure(call, `saved_result_not_found: ${path}`);
    return { callId: call.id, content: text };
  }

  // What every call that reaches the sandbox passes through first.
  const sandboxed: ToolRunner = {
    run: async (call, signal) => {
      const command = call.arguments["command"];
      if (
        (call.name === "run_shell" || call.name === APP_STATUS_TOOL) &&
        typeof command === "string" &&
        runsInBackground(command)
      ) {
        let content = `refused: ${APP_STATUS_TOOL} keeps the program running and stops it and everything it starts itself, so give the command without &, nohup, disown or setsid.`;
        if (call.name === "run_shell") {
          content = `refused: nothing runs in the background here, so start a program that keeps running, such as a server, a bot or a desktop app, with ${APP_STATUS_TOOL}.`;
        }
        return failure(call, content);
      }

      if (call.name === APP_STATUS_TOOL) {
        const sandbox = await session.open(signal);
        const input = AppStatusInput(call.arguments);
        if (input instanceof type.errors)
          return failure(call, `invalid_input: ${input.summary}`);
        const next = resolveNextRun(
          input,
          session.declaredRun(),
          (await sandbox.appState()) !== undefined,
        );
        if (!next && !(await sandbox.appState()))
          return failure(
            call,
            `nothing runs: the project has no stack.run, so it serves nothing to open. Give ${APP_STATUS_TOOL} the command that starts its program.`,
          );
        const app = await startUntilReady(sandbox, next, signal);
        let answers: number | null = null;
        try {
          const response = await fetch(app.url, {
            signal: AbortSignal.timeout(3000),
          });
          answers = response.status;
        } catch {
          // An app that does not answer yet reads as null; the payload still reports its state.
        }
        const payload: Record<string, unknown> = { ...app, answers };
        const versions = session.versions();
        if (versions) payload["versioning"] = versions.status();
        const result: ToolCallResult = {
          callId: call.id,
          content: JSON.stringify(payload),
        };
        if (!app.running) result.isError = true;
        return result;
      }

      const workspace = await real();
      const path = call.arguments["path"];
      if (
        call.name === "read_file" &&
        typeof path === "string" &&
        isSavedResultUri(path)
      )
        return readSaved(call, path);

      if (typeof path === "string" && outsideWorkspace(workspace, path)) {
        await session.open(signal);
        return failure(
          call,
          `path_outside_workspace: ${path} is not inside the workspace ${workspace}; ${await meant(workspace, path)}`,
        );
      }

      if (WRITES.has(call.name)) {
        if (
          typeof path === "string" &&
          relative(workspace, resolve(workspace, path)) === CHECKS_FILE
        ) {
          await session.open(signal);
          if (session.readOnlyPaths().includes(CHECKS_FILE))
            return failure(call, CHECKS_FIXED);
        }
        let field = "new_string";
        if (call.name === "write_file") field = "content";
        if (typeof call.arguments[field] !== "string") {
          let cause = "";
          if ("_raw" in call.arguments)
            cause = " because the call's arguments were not valid JSON";
          return failure(
            call,
            `${field}_missing: the ${field} argument did not arrive${cause}. Long text arrives reliably in parts: write_file a short first part, then add the rest with edit_file a section at a time.`,
          );
        }
      }

      const content = call.arguments["content"];
      if (
        call.name === "write_file" &&
        typeof path === "string" &&
        typeof content === "string"
      ) {
        let existing: string | undefined;
        try {
          existing = await readFile(resolve(workspace, path), "utf8");
        } catch (error) {
          if (
            !hasCode(error) ||
            !["ENOENT", "EISDIR", "ENOTDIR"].includes(error.code)
          ) {
            log.warn("Reading the file a write replaces failed", {
              ...errorCode(error),
              ...requestErrorMetadata(error),
            });
          }
        }
        if (existing === content)
          return {
            callId: call.id,
            content: `unchanged: ${relative(workspace, resolve(workspace, path))} already has exactly this content; the earlier write succeeded`,
          };
      }

      const sandbox = await session.open(signal);
      const ran = await sandbox.run(call, signal);
      let result = ran;
      if (!design && passedCheck(call, ran)) {
        const filed = await fileCheckedApp(
          session.versions(),
          () => session.fileWorkspace(workspace),
          signal,
        );
        result = { ...ran, content: `${ran.content}\n${filed}` };
      }
      return {
        ...result,
        content: result.content.replaceAll(workspace + sep, ""),
      };
    },
  };

  const gate = packageInstall
    ? createPackageGate(session.directory, sandboxed, () =>
        session.approvedPackages(),
      )
    : undefined;

  // The gate first: installs are its own, and a command line that fetches around it is refused.
  const native: ToolRunner = {
    run: async (call, signal) => {
      if (gate?.handles(call.name)) return gate.run(call, signal);
      if (call.name === "run_shell" || call.name === APP_STATUS_TOOL) {
        const refused = await gate?.refuseShell(call, signal);
        if (refused) return refused;
      }
      return sandboxed.run(call, signal);
    },
  };

  const restartForPackages = async (): Promise<string> => {
    const sandbox = await session.current();
    if (!sandbox) return "";
    try {
      const app = await sandbox.restartApp();
      if (!app) return "";
      return `The app restarted to load the new packages; it answers at ${app.url}.`;
    } catch (error) {
      log.warn(
        "Restarting the app for new packages failed",
        requestErrorMetadata(error),
      );
      return `The app did not restart for the new packages; ${APP_STATUS_TOOL} starts it again.`;
    }
  };

  const installImports = async (
    call: ToolCall,
    path: string,
    signal: AbortSignal,
  ): Promise<string> => {
    const workspace = await real();
    const missing = await undeclaredImports(workspace, path);
    if (!missing?.packages.length) return "";
    const { packages } = missing;
    const directory = missing.directory || ".";
    const manifest = join(directory, "package.json");
    if (!WorkspacePath.allows(directory))
      return `${path} imports ${packages.join(", ")}, which ${manifest} does not list.`;
    const present = await installedPackages(workspace);
    const ask = packages.filter((name) => !present.has(name));
    const auto = packages.filter((name) => present.has(name));
    const notes: string[] = [];
    if (auto.length) {
      const installed = await native.run(
        {
          id: `${call.id}-imports`,
          name: PACKAGE_INSTALL_TOOL,
          arguments: { workspace: directory, packages: auto },
        },
        signal,
      );
      if (toolSucceeded(installed)) {
        let restarted = "";
        if (loadedByApp(workspace, path))
          restarted = await restartForPackages();
        let pronoun = "they were";
        if (auto.length === 1) pronoun = "it was";
        notes.push(
          `${path} imports ${auto.join(", ")}, which ${manifest} did not list, so ${pronoun} installed into ${directory}. ${restarted}`.trim(),
        );
      } else {
        notes.push(
          `Installing ${auto.join(", ")} into ${directory}, which ${path} imports, failed:\n${installed.content.slice(-1500)}`,
        );
      }
    }
    if (ask.length) {
      let pronoun = "them";
      if (ask.length === 1) pronoun = "it";
      notes.push(
        `${path} imports ${ask.join(", ")}, which ${manifest} does not list. Add ${pronoun} with ${PACKAGE_INSTALL_TOOL} ${JSON.stringify({ workspace: directory, packages: ask })}`,
      );
    }
    return notes.join("\n");
  };

  const typeProbes = createTypeProbeBatcher();
  // A screen sync writes back the mockup it read, so it must not overlap another design write.
  const designFiles = createSerialQueue();
  const runNative = async (call: ToolCall, signal: AbortSignal) => {
    const path = call.arguments["path"];
    if (!WRITES.has(call.name) || typeof path !== "string")
      return native.run(call, signal);
    const workspace = await real();
    if (!touchesDesigns(workspace, path)) return native.run(call, signal);
    return designFiles.enqueue(async () => {
      const output = await native.run(call, signal);
      if (!output.isError) await syncDesignScreensOnDisk(workspace);
      return output;
    });
  };
  const finishProbeBatch = async (
    batch: string[] | undefined,
    callId: string,
    signal: AbortSignal,
  ): Promise<string> => {
    if (!batch) return "";
    const sandbox = await session.current();
    if (!sandbox) return "";
    return typeProbeBatch(sandbox, await real(), batch, callId, signal);
  };

  const runCall = async (
    rawCall: ToolCall,
    signal: AbortSignal,
    leaveProbe: (written?: string) => string[] | undefined,
  ): Promise<ToolCallResult> => {
    const rawPath = rawCall.arguments["path"];
    let call = rawCall;
    if (typeof rawPath === "string" && !isSavedResultUri(rawPath)) {
      const named = workspacePath(await real(), rawPath);
      call = {
        ...rawCall,
        arguments: {
          ...rawCall.arguments,
          path: design ? designPath(named) : named,
        },
      };
    }

    if (design && call.name === CHECK_DESIGN_TOOL) {
      await session.open(signal);
      const submission = session.designSubmission();
      if (!submission) throw new Error("design_submission_missing");
      await designFiles.enqueue(async () =>
        syncDesignScreensOnDisk(await real()),
      );
      const checked = await submission.run(call, signal);
      const verdict = type({ checkPassed: "boolean" })(checked.detail);
      if (!(verdict instanceof type.errors))
        session.noteCheck(verdict.checkPassed);
      return checked;
    }
    if (!offered(call.name)) return failure(call, `unknown_tool: ${call.name}`);

    const output = await runNative(call, signal);
    let ran = output;
    if (call.name === "read_file")
      ran = { ...output, content: withoutSplicedScreens(output.content) };
    const detail = appCheckDetail(call, ran);
    let result = ran;
    if (detail) {
      result = { ...ran, detail };
      session.noteCheck(detail.checkPassed);
    } else if (VERSIONED.has(call.name) && !ran.isError) session.noteChange();

    const versions = session.versions();
    if (versions && VERSIONED.has(call.name) && !passedCheck(call, result))
      versions.schedule(EDIT);
    const versioning = versions?.unheard();

    if (result.isError || !REPORTING.has(call.name)) {
      const probe = await finishProbeBatch(leaveProbe(), call.id, signal);
      const notes = [probe, versioning].filter(Boolean);
      if (notes.length)
        return { ...result, content: [result.content, ...notes].join("\n\n") };
      return result;
    }

    const notes: string[] = [];
    const path = call.arguments["path"];
    if (WRITES.has(call.name) && typeof path === "string") {
      if (packageInstall) notes.push(await installImports(call, path, signal));
      notes.push(await finishProbeBatch(leaveProbe(path), call.id, signal));
    }
    if (INSTALLS.has(call.name) && toolSucceeded(result)) {
      await session.markSetupReady();
      notes.push(await restartForPackages());
    }
    if (versioning) notes.push(versioning);
    const sandbox = await session.current();
    const reports = sandbox ? await sandbox.reports() : [];
    if (reports.length)
      notes.push(
        `The running app reports:\n${reports.map((report) => `- ${report}`).join("\n")}`,
      );
    return {
      ...result,
      content: [result.content, ...notes.filter(Boolean)].join("\n\n"),
    };
  };

  return {
    async run(call: ToolCall, signal: AbortSignal): Promise<ToolCallResult> {
      const isWrite = !design && WRITES.has(call.name);
      if (isWrite) typeProbes.enter();
      let probeLeft = false;
      const leaveProbe = (written?: string) => {
        if (!isWrite || probeLeft) return undefined;
        probeLeft = true;
        return typeProbes.leave(written);
      };
      let result: ToolCallResult;
      try {
        result = await runCall(call, signal, leaveProbe);
      } finally {
        if (isWrite && !probeLeft) {
          probeLeft = true;
          typeProbes.abort();
        }
      }
      const drained = await finishProbeBatch(
        typeProbes.drain(),
        call.id,
        signal,
      );
      const setup = session.consumeSetupFailure();
      if (setup === undefined && !drained) return result;
      const parts: string[] = [];
      if (setup !== undefined) parts.push(setup);
      if (result.content) parts.push(result.content);
      if (drained) parts.push(drained);
      return { ...result, content: parts.join("\n\n") };
    },
  };
}

const dispatches = new WeakMap<
  WorkspaceSession,
  ReturnType<typeof createDispatch>
>();

function answer(result: ToolCallResult): ToolResult {
  return {
    content: result.content,
    ...(result.detail === undefined ? {} : { detail: result.detail }),
    ...(result.isError ? { isError: true as const } : {}),
  };
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * The tools an agent is given for the workspace its role declares. The worker opens the run's
 * workspace slot before a tool marked `workspace` runs; a call that finds no open slot is told so.
 */
export function codingTools(
  workspaces: CodingWorkspaces,
  policy: WorkspacePolicy,
): PluginTool[] {
  const design = policy.workspace.kind === "design";
  const handle = async (
    name: string,
    input: unknown,
    context: ToolContext,
  ): Promise<ToolResult> => {
    const call: ToolCall = {
      id: context.call.id,
      name,
      arguments: (input ?? {}) as Record<string, unknown>,
    };
    const session =
      context.workspace === undefined
        ? undefined
        : workspaces.session(context.workspace);
    if (!session)
      return {
        content:
          "workspace_unprepared: this run's workspace is not open, so no tool can read or save files here, and this will not succeed by trying again: stop and reply with what happened.",
        isError: true,
      };
    let dispatch = dispatches.get(session);
    if (!dispatch) {
      dispatch = createDispatch(session, policy, context.hub);
      dispatches.set(session, dispatch);
    }
    try {
      return answer(await dispatch.run(call, context.signal));
    } catch (error) {
      if (context.signal.aborted) throw error;
      log.warn("A workspace tool call failed: {tool}", {
        tool: name,
        ...requestErrorMetadata(error),
      });
      return { content: message(error), isError: true };
    }
  };

  const tool = (
    name: string,
    description: string,
    input: { infer: unknown },
    approval?: "ask",
  ): PluginTool => ({
    name,
    description,
    input: input as PluginTool["input"],
    workspace: true,
    ...(approval ? { approval } : {}),
    run: (args, context) => handle(name, args, context),
  });

  const tools: PluginTool[] = (
    Object.keys(WORKSPACE_TOOLS) as WorkspaceToolName[]
  )
    .filter((name) => !design || DESIGNER_TOOLS.has(name))
    .map((name) =>
      tool(
        name,
        name === "run_shell"
          ? shellDescription(Object.keys(policy.workspace.commands))
          : WORKSPACE_TOOLS[name].description,
        WORKSPACE_TOOLS[name].input,
      ),
    );

  if (policy.workspace.kind === "app") {
    const [install, planned] = packageInstallDefinitions;
    tools.push(
      tool(
        PACKAGE_INSTALL_TOOL,
        install!.description,
        PackageInstallInput,
        policy.workspace.packageInstall === "ask" ? "ask" : undefined,
      ),
      tool(PLANNED_INSTALL_TOOL, planned!.description, PackageInstallInput),
      tool(APP_STATUS_TOOL, APP_STATUS_DESCRIPTION, AppStatusInput),
    );
  } else
    tools.push(
      tool(
        CHECK_DESIGN_TOOL,
        checkDesignDefinition.description,
        type({ "+": "reject" }),
      ),
    );
  return tools;
}
