import { readFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { type } from "arktype";
import { defineTool, type BaseEnv } from "@intx/agent/authoring";
import { getLogger } from "@intx/log";
import { posix } from "@intx/tools-posix/sidecar-bundle";
import { HUB_CREDENTIAL_HANDLE } from "@intx/types/credential-delivery";
import { hasCode } from "@intx/types/has-code";
import type {
  ContextStore,
  ToolCall,
  ToolResult,
  ToolRunner,
} from "@intx/types/runtime";
import type { RuntimeCapabilities } from "@intx/types/runtime-capabilities";
import { ToolDefinition } from "@intx/types/runtime-core";
import { trimShellOutput } from "@corbits-builder/agent-compaction";
import type { WorkspaceInputs } from "@corbits-builder/plugin";
import { resolveWorkflowProjectScope } from "@corbits-builder/plugin/project-scope";
import {
  PACKAGE_INSTALL_TOOL,
  PLANNED_INSTALL_TOOL,
  WorkspacePath,
} from "@corbits-builder/schemas/package-install";
import { checkDesignDefinition } from "../config/design.ts";
import { errorCode, requestErrorMetadata } from "../request-error.ts";
import { savedResultTools } from "../workflows/saved-result-tools.ts";
import { EDIT, readApprovedPackages } from "./app-repository.ts";
import { browserTools } from "./browser.ts";
import type { BrowserCatalog } from "./browser-catalog.ts";
import {
  DONE_CHECKS_TOOL,
  DoneChecksCall,
} from "@corbits-builder/schemas/check-detail";
import {
  APP_STATUS_TOOL,
  AppStatusInput,
  createCodingTools,
  startedRun,
} from "./coding-tools.ts";
import { CHECK_DESIGN_TOOL, touchesDesigns } from "./design-submission.ts";
import { undeclaredImports } from "./import-scan.ts";
import { installedPackages, installsPackages } from "./package-install.ts";
import type { DevApp, Running } from "./posix-sandbox.ts";
import { syncDesignScreensOnDisk, withoutSplicedScreens } from "./starter.ts";
import { createTypeProbeBatcher, typeProbeBatch } from "./type-probe.ts";
import {
  createWorkspaceSession,
  type BuildExecutor,
  type WorkspaceConfig,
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
  shellTimedOut,
  toolSucceeded,
  workspacePath,
} from "./workspace-paths.ts";

const ApprovalMode = type.or("'ask'", "'allow'");

export interface CodingSidecarEnv extends BaseEnv {
  toolCwd: string;
  capabilities: RuntimeCapabilities;
}

const log = getLogger(["corbits-builder", "hub", "sidecar-coding-tools"]);

// A lone `&` (not `&&`, `2>&1` or `&>`), nohup, disown, and setsid background a command and hang.
const BACKGROUND = /(?<![&|>])&(?![&>])|\b(nohup|disown|setsid)\b/;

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

const doneChecksDefinition = {
  name: DONE_CHECKS_TOOL,
  description:
    "Runs the named checks of a plugin through the hub against the project's code as saved, once the workspace's last version is saved.",
  inputSchema: { ...DoneChecksCall.toJsonSchema() },
};

const READY_MS = 60_000;
const READY_POLL_MS = 250;

function runsInBackground(command: string): boolean {
  return BACKGROUND.test(command.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, "''"));
}

// The whole output is saved under its own hash. Call ids repeat within a conversation, and a
// command that fails the same way twice must read the same, which the director's brake compares.
export async function trimShellResult(
  storage: Pick<ContextStore, "writeBlob">,
  result: ToolResult,
): Promise<ToolResult> {
  if (typeof result.content !== "string") return result;
  const { content, blob } = trimShellOutput(
    result.content,
    `shell-${Bun.hash(result.content).toString(36)}`,
  );
  if (!blob) return { ...result, content };
  try {
    await storage.writeBlob(blob.key, blob.bytes, blob.contentType);
  } catch (error) {
    // The command already ran, and a throw here fails every call of its parallel batch.
    log.warn("Saving a long shell output failed", requestErrorMetadata(error));
    return result;
  }
  return { ...result, content };
}

// A program that installs packages as it starts keeps running, so its install is never known to
// have finished and the record of what node_modules holds stays away.
const stillInstalling = () => false;

// Whether starting the app runs an install: in the command named or, with none named, in the one
// the app last ran, which is the one that starts again.
export function startInstalls(
  next: Running | undefined,
  app: Pick<DevApp, "command"> | undefined,
): boolean {
  const command = next?.run.command ?? app?.command;
  return command !== undefined && installsPackages(command);
}

// Whether a call's files get a version. A passing check makes its own. A command stopped at its
// own time limit left files that may be half-written, and so did any call stopped earlier in the
// run, which a later call that finishes does not make whole.
export function versionsCall(
  call: ToolCall,
  result: ToolResult,
  interrupted: boolean,
): boolean {
  return (
    !interrupted &&
    VERSIONED.has(call.name) &&
    appCheckDetail(call, result)?.checkPassed !== true &&
    !shellTimedOut(result)
  );
}

async function startUntilReady(
  executor: BuildExecutor,
  next: Running | undefined,
  signal: AbortSignal,
): Promise<DevApp> {
  let app = await executor.app(next);
  const deadline = Date.now() + READY_MS;
  while (app.running && !app.ready && Date.now() < deadline) {
    signal.throwIfAborted();
    await Bun.sleep(READY_POLL_MS);
    app = executor.appState() ?? app;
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

export const BrowserTools = type({
  "+": "reject",
  definitions: type({ name: "string", "approval?": "'ask'" }).array(),
  tools: ToolDefinition.array(),
});
export type BrowserTools = typeof BrowserTools.infer;

function buildToolDefinitions(policy: {
  approval: "ask" | "allow";
  design: boolean;
  packageInstall?: "ask" | "allow" | undefined;
  browser?: BrowserCatalog | undefined;
}) {
  const isOffered = (name: string) =>
    !policy.design || DESIGNER_TOOLS.has(name);
  const defs: { name: string; approval?: "ask" }[] = posix.definitions
    .filter((tool) => isOffered(tool.name))
    .map((tool) => {
      if (policy.approval === "ask")
        return { name: tool.name, approval: "ask" };
      return { name: tool.name };
    });

  if (policy.packageInstall) {
    if (policy.packageInstall === "ask") {
      defs.push({ name: PACKAGE_INSTALL_TOOL, approval: "ask" });
    } else {
      defs.push({ name: PACKAGE_INSTALL_TOOL });
    }
    defs.push({ name: PLANNED_INSTALL_TOOL });
  }

  if (policy.design) {
    defs.push({ name: CHECK_DESIGN_TOOL });
  } else {
    if (policy.approval === "ask") {
      defs.push({ name: APP_STATUS_TOOL, approval: "ask" });
    } else {
      defs.push({ name: APP_STATUS_TOOL });
    }
    defs.push({ name: DONE_CHECKS_TOOL });
  }

  if (policy.browser) defs.push(...policy.browser.definitions);
  return defs;
}

export function createSidecarCodingTools(policy: {
  role: string;
  approval: "ask" | "allow";
  workspace: WorkspaceConfig;
  packageInstall?: "ask" | "allow";
  browser?: BrowserCatalog | undefined;
  inputs?: WorkspaceInputs | undefined;
}) {
  if (!ApprovalMode.allows(policy.approval)) {
    throw new Error("invalid_coding_policy");
  }
  const design = policy.workspace.kind === "design";
  const passedCheck = (call: ToolCall, result: ToolResult) =>
    appCheckDetail(call, result)?.checkPassed === true;
  const offered = (name: string) => !design || DESIGNER_TOOLS.has(name);

  return defineTool<CodingSidecarEnv>({
    id: "@corbits-builder/coding/sidecar-posix",
    credentials: [{ handle: HUB_CREDENTIAL_HANDLE }],
    requires: ["toolCwd", "capabilities"],
    definitions: buildToolDefinitions({
      approval: policy.approval,
      design,
      packageInstall: policy.packageInstall,
      browser: policy.browser,
    }),
    factory: (env) => {
      const savedResults = savedResultTools(env);
      const session = createWorkspaceSession({
        role: policy.role,
        toolCwd: env.toolCwd,
        capabilities: env.capabilities,
        workspace: policy.workspace,
        hasBrowser: policy.browser !== undefined,
        inputs: policy.inputs,
      });

      let browser:
        | {
            url: string;
            tools: Promise<
              ReturnType<Awaited<ReturnType<typeof browserTools>>>
            >;
          }
        | undefined;

      // Every install reaches the sandbox as a command line: the install tools' own, the one a
      // write's imports bring, and a shell install the gate let through. Each goes, one at a time,
      // between the removal and the return of the record of what node_modules holds, so one that
      // was cut short has setup run again.
      const runInSandbox = (
        executor: BuildExecutor,
        call: ToolCall,
        signal: AbortSignal,
      ) => {
        const command = call.arguments?.["command"];
        const runs = () => executor.run(call, signal);
        if (
          call.name === "run_shell" &&
          typeof command === "string" &&
          installsPackages(command)
        ) {
          return session.install(runs, toolSucceeded);
        }
        return runs();
      };
      const startApp = (
        executor: BuildExecutor,
        next: Running | undefined,
        signal: AbortSignal,
      ) => {
        const starts = () => startUntilReady(executor, next, signal);
        if (startInstalls(next, executor.appState())) {
          return session.install(starts, stillInstalling);
        }
        return starts();
      };

      const lazySandbox: ToolRunner = {
        run: async (call, signal) => {
          const ready = session.open(signal);
          const command = call.arguments?.["command"];
          if (
            (call.name === "run_shell" || call.name === APP_STATUS_TOOL) &&
            typeof command === "string" &&
            runsInBackground(command)
          ) {
            let content = `refused: ${APP_STATUS_TOOL} keeps the program running and stops it and everything it starts itself, so give the command without &, nohup, disown or setsid.`;
            if (call.name === "run_shell") {
              content = `refused: nothing runs in the background here, so start a program that keeps running, such as a server, a bot or a desktop app, with ${APP_STATUS_TOOL}.`;
            }
            return { callId: call.id, content, isError: true };
          }

          if (call.name === APP_STATUS_TOOL) {
            const executor = await ready;
            const input = AppStatusInput(call.arguments);
            if (input instanceof type.errors) {
              return {
                callId: call.id,
                content: `invalid_input: ${input.summary}`,
                isError: true,
              };
            }
            const next = resolveNextRun(
              input,
              session.declaredRun(),
              executor.appState() !== undefined,
            );
            if (!next && !executor.appState()) {
              return {
                callId: call.id,
                content: `nothing runs: the project has no stack.run, so it serves nothing to open. Give ${APP_STATUS_TOOL} the command that starts its program.`,
                isError: true,
              };
            }
            const app = await startApp(executor, next, signal);
            const answers = await fetch(app.url, {
              signal: AbortSignal.timeout(3000),
            }).then(
              (response) => response.status,
              () => null,
            );
            const payload: Record<string, unknown> = { ...app, answers };
            const repo = session.repository();
            if (repo) payload["versioning"] = repo.status();
            const result: ToolResult = {
              callId: call.id,
              content: JSON.stringify(payload),
            };
            if (!app.running) result.isError = true;
            return result;
          }

          const workspace = await session.workspace(signal);
          const path = call.arguments?.["path"];
          if (
            call.name === "read_file" &&
            typeof path === "string" &&
            path.startsWith("tool-output://")
          ) {
            return savedResults.run(call, signal);
          }

          if (typeof path === "string" && outsideWorkspace(workspace, path)) {
            await ready;
            return {
              callId: call.id,
              content: `path_outside_workspace: ${path} is not inside the workspace ${workspace}; ${await meant(workspace, path)}`,
              isError: true,
            };
          }

          if (WRITES.has(call.name)) {
            if (
              typeof path === "string" &&
              relative(workspace, resolve(workspace, path)) === CHECKS_FILE
            ) {
              await ready;
              if (session.readOnlyPaths().includes(CHECKS_FILE)) {
                return {
                  callId: call.id,
                  content: CHECKS_FIXED,
                  isError: true,
                };
              }
            }
            const args = call.arguments ?? {};
            let field = "new_string";
            if (call.name === "write_file") field = "content";
            if (typeof args[field] !== "string") {
              let cause = "";
              if ("_raw" in args) {
                cause = " because the call's arguments were not valid JSON";
              }
              return {
                callId: call.id,
                content: `${field}_missing: the ${field} argument did not arrive${cause}. Long text arrives reliably in parts: write_file a short first part, then add the rest with edit_file a section at a time.`,
                isError: true,
              };
            }
          }

          const content = call.arguments?.["content"];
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
            if (existing === content) {
              return {
                callId: call.id,
                content: `unchanged: ${relative(workspace, resolve(workspace, path))} already has exactly this content; the earlier write succeeded`,
              };
            }
          }

          const ran = await runInSandbox(await ready, call, signal);
          let result = ran;
          if (!design && passedCheck(call, ran)) {
            const filed = await fileCheckedApp(
              session.repository(),
              () => session.fileWorkspace(workspace, signal),
              signal,
            );
            result = { ...ran, content: `${ran.content}\n${filed}` };
          }
          if (typeof result.content === "string") {
            return {
              ...result,
              content: result.content.replaceAll(workspace + sep, ""),
            };
          }
          return result;
        },
      };

      const restartForPackages = async (): Promise<string> => {
        const executor = await session.currentExecutor();
        if (!executor) return "";
        const restarts = async () => executor.restartApp();
        try {
          let app: DevApp | undefined;
          if (startInstalls(undefined, executor.appState())) {
            app = await session.install(restarts, stillInstalling);
          } else {
            app = await restarts();
          }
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
        const workspace = await session.workspace(signal);
        const missing = await undeclaredImports(workspace, path);
        if (!missing?.packages.length) return "";
        const { packages } = missing;
        const directory = missing.directory || ".";
        const manifest = join(directory, "package.json");
        if (!WorkspacePath.allows(directory)) {
          return `${path} imports ${packages.join(", ")}, which ${manifest} does not list.`;
        }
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
            if (loadedByApp(workspace, path)) {
              restarted = await restartForPackages();
            }
            let pronoun = "they were";
            if (auto.length === 1) pronoun = "it was";
            notes.push(
              `${path} imports ${auto.join(", ")}, which ${manifest} did not list, so ${pronoun} installed into ${directory}. ${restarted}`.trim(),
            );
          } else {
            notes.push(
              `Installing ${auto.join(", ")} into ${directory}, which ${path} imports, failed:\n${String(installed.content).slice(-1500)}`,
            );
          }
        }
        if (ask.length) {
          let pronoun = "them";
          if (ask.length === 1) pronoun = "it";
          notes.push(
            `${path} imports ${ask.join(", ")}, which ${manifest} does not list. Add ${pronoun} with install_packages ${JSON.stringify({ workspace: directory, packages: ask })}`,
          );
        }
        return notes.join("\n");
      };

      const browserNames = new Set(
        policy.browser?.tools.map((tool) => tool.name),
      );
      const runBrowser = async (call: ToolCall, signal: AbortSignal) => {
        const url = await (await session.open(signal)).browser();
        if (browser?.url !== url) {
          // oxlint-disable-next-line promise/prefer-await-to-then
          void browser?.tools.then(
            (tools) => tools.dispose?.(),
            () => undefined,
          );
          // oxlint-disable-next-line promise/prefer-await-to-then
          const tools = browserTools(url).then((factory) => factory(env));
          browser = { url, tools };
          // oxlint-disable-next-line promise/prefer-await-to-then
          tools.catch(() => {
            if (browser?.tools === tools) browser = undefined;
          });
        }
        return (await browser.tools).run(call, signal);
      };

      const codingOptions: Parameters<typeof createCodingTools>[0] = {
        runFolder: env.toolCwd,
        workspace: session.workspace,
        executor: lazySandbox,
        commands: Object.keys(policy.workspace.commands),
        approval: policy.approval,
        app: !design,
      };
      if (policy.packageInstall) {
        codingOptions.approvedPackages = async (signal: AbortSignal) =>
          readApprovedPackages(
            env.capabilities,
            await resolveWorkflowProjectScope(
              env.capabilities,
              policy.role,
              signal,
            ),
            signal,
          );
      }
      const native = createCodingTools(codingOptions).factory(env);

      const typeProbes = createTypeProbeBatcher();
      const finishProbeBatch = async (
        batch: string[] | undefined,
        callId: string,
        signal: AbortSignal,
      ): Promise<string> => {
        if (!batch) return "";
        const executor = await session.currentExecutor();
        if (!executor) return "";
        return typeProbeBatch(
          executor,
          await session.workspace(signal),
          batch,
          callId,
          signal,
        );
      };

      const runCall = async (
        rawCall: ToolCall,
        signal: AbortSignal,
        leaveProbe: (written?: string) => string[] | undefined,
      ): Promise<ToolResult> => {
        const rawPath = rawCall.arguments?.["path"];
        let call = rawCall;
        if (typeof rawPath === "string") {
          const named = workspacePath(await session.workspace(signal), rawPath);
          let resolvedPath = named;
          if (design) resolvedPath = designPath(named);
          call = {
            ...rawCall,
            arguments: { ...rawCall.arguments, path: resolvedPath },
          };
        }

        if (browserNames.has(call.name)) return runBrowser(call, signal);
        if (!design && call.name === DONE_CHECKS_TOOL) {
          const detail = await session.runDoneChecks(
            DoneChecksCall.assert(call.arguments),
            signal,
          );
          return {
            callId: call.id,
            content: JSON.stringify(detail),
            detail,
          };
        }
        if (design && call.name === CHECK_DESIGN_TOOL) {
          await session.open(signal);
          const submission = session.designSubmission();
          if (!submission) throw new Error("design_submission_missing");
          await syncDesignScreensOnDisk(await session.workspace(signal));
          return submission.run(call, signal);
        }
        if (!offered(call.name)) {
          return {
            callId: call.id,
            content: `unknown_tool: ${call.name}`,
            isError: true,
          };
        }

        const output = await native.run(call, signal);
        let ran = output;
        if (call.name === "read_file" && typeof output.content === "string") {
          ran = { ...output, content: withoutSplicedScreens(output.content) };
        }
        const detail = appCheckDetail(call, ran);
        let result = ran;
        if (detail) result = { ...ran, detail };

        const repo = session.repository();
        if (repo && versionsCall(call, result, session.interrupted())) {
          repo.schedule(EDIT);
        }
        if (call.name === "run_shell") {
          result = await trimShellResult(env.storage, result);
        }
        let versioning: string | undefined;
        if (typeof result.content === "string") versioning = repo?.unheard();

        if (
          result.isError ||
          typeof result.content !== "string" ||
          !REPORTING.has(call.name)
        ) {
          const probe = await finishProbeBatch(leaveProbe(), call.id, signal);
          const notes = [probe, versioning].filter(Boolean);
          if (notes.length && typeof result.content === "string") {
            return {
              ...result,
              content: [result.content, ...notes].join("\n\n"),
            };
          }
          return result;
        }

        const notes: string[] = [];
        const path = call.arguments["path"];
        const executor = await session.currentExecutor();
        if (WRITES.has(call.name) && typeof path === "string") {
          const workspace = await session.workspace(signal);
          if (policy.packageInstall) {
            notes.push(await installImports(call, path, signal));
          }
          notes.push(await finishProbeBatch(leaveProbe(path), call.id, signal));
          if (touchesDesigns(workspace, path)) {
            await syncDesignScreensOnDisk(workspace);
          }
        }
        if (INSTALLS.has(call.name) && toolSucceeded(result)) {
          notes.push(await restartForPackages());
        }
        if (versioning) notes.push(versioning);
        const reports = executor?.reports();
        if (reports?.length) {
          notes.push(
            `The running app reports:\n${reports.map((report) => `- ${report}`).join("\n")}`,
          );
        }
        return {
          ...result,
          content: [result.content, ...notes.filter(Boolean)].join("\n\n"),
        };
      };

      const extraDefinitions = [];
      if (design) extraDefinitions.push(checkDesignDefinition);
      else extraDefinitions.push(doneChecksDefinition);
      if (policy.browser) extraDefinitions.push(...policy.browser.tools);

      return {
        ...native,
        definitions: [
          ...native.definitions.filter((tool) => offered(tool.name)),
          ...extraDefinitions,
        ],
        run: async (call, signal) => {
          const isWrite = !design && WRITES.has(call.name);
          if (isWrite) typeProbes.enter();
          let probeLeft = false;
          const leaveProbe = (written?: string) => {
            if (!isWrite || probeLeft) return undefined;
            probeLeft = true;
            return typeProbes.leave(written);
          };
          let result: ToolResult;
          try {
            result = await session.duringCall(signal, () =>
              runCall(call, signal, leaveProbe),
            );
          } finally {
            // A write stopped by its caller may have left its file half-written, whether the stop
            // reached it in the sandbox or in the work around it. A stopped read changed nothing.
            if (isWrite && signal.aborted) session.markInterrupted();
            if (isWrite && !probeLeft) {
              probeLeft = true;
              typeProbes.abort();
            }
          }
          if (typeof result.content !== "string") return result;
          const drained = await finishProbeBatch(
            typeProbes.drain(),
            call.id,
            signal,
          );
          const failure = session.consumeSetupFailure();
          if (failure === undefined && !drained) return result;
          const parts: string[] = [];
          if (failure !== undefined) parts.push(failure);
          if (result.content) parts.push(result.content);
          if (drained) parts.push(drained);
          return { ...result, content: parts.join("\n\n") };
        },
        dispose: async () => {
          try {
            await session.closeResources();
            await native.dispose?.();
            await browser?.tools.then(
              (tools) => tools.dispose?.(),
              () => undefined,
            );
            await session.disposeSandbox();
          } finally {
            // A step that failed above must not keep the writer lock from the project's next run.
            await session.releaseWorkspace();
          }
        },
      };
    },
  });
}
