import {
  ADDRESS_VALUE,
  answers,
  appFiles,
  isAllowedPreviewUrl,
} from "@corbits-builder/isolation/preview-runner";
import type { HostTool, ToolResult } from "@corbits-builder/isolation/tools";
import { declaredRun } from "@corbits-builder/plugin";
import type { LiveApp } from "@corbits-builder/schemas/artifact";
import {
  FORM_FACTOR,
  savedFormFactors,
} from "@corbits-builder/schemas/form-factor";
import {
  runTargets,
  savedRun,
} from "@corbits-builder/schemas/installed-workflows";
import { type } from "arktype";
import { readPort } from "../db/environment.ts";
import { isDigits, refused, type SessionContext } from "./shared.ts";

const RUN_VALUE = "stack.run";

const PreviewCall = type({
  "+": "reject",
  "address?": "string | number",
  "run?": "string",
  "port?": "string",
  "extraPorts?": "string | string[]",
  "stop?": "boolean",
  "target?": "string",
  "folder?": "string",
});

function hostPorts(): readonly number[] {
  const serverPort = readPort("PORT", 8100);
  return [serverPort, readPort("FILES_PORT", serverPort + 1)];
}

/** A bare port is on this machine; only loopback addresses outside Builder's own ports are allowed. */
function addressOf(given: string | number): URL | undefined {
  const text = String(given).trim();
  const blocked = hostPorts();
  if (isDigits(text)) {
    const port = Number(text);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return undefined;
    const url = new URL(`http://127.0.0.1:${String(port)}/`);
    return isAllowedPreviewUrl(url, blocked) ? url : undefined;
  }
  if (!URL.canParse(text)) return undefined;
  const url = new URL(text);
  return isAllowedPreviewUrl(url, blocked) ? url : undefined;
}

/** What is declared and how the person's preview stands now. */
async function shown(
  session: SessionContext,
  lead = "",
  liveState?: LiveApp,
): Promise<ToolResult> {
  const { values } = session.project.data;
  const address = values[ADDRESS_VALUE];
  const run = declaredRun(values);
  let declared: string | undefined;
  if (typeof address === "string") declared = `the app running at ${address}`;
  else if (run && !(run instanceof type.errors))
    declared = `\`${run.command}\` run from app/, its port in $${run.port}`;
  if (declared === undefined)
    return {
      content:
        `${lead}Nothing is declared, so the person has no preview.`.trim(),
      data: { address: null, run: null, state: "not_built" },
    };
  const state = liveState ?? (await session.preview.state());
  let how: string = state.state;
  if (state.state === "running") {
    how = `running at ${String(state.url)}, the address the person's Preview shows. Builder already checked that it answers. Your shell cannot curl or bind loopback ports, so open it with builder look`;
  } else if (state.state === "failed") {
    how = `failed: ${String(state.error)}${state.log?.length ? `\n${state.log.join("\n")}` : ""}`;
  }
  return {
    content: `${lead}Declared: ${declared}.\nPreview: ${how}`,
    data: {
      address: typeof address === "string" ? address : null,
      run: run ?? null,
      ...state,
    },
  };
}

async function previewCall(
  session: SessionContext,
  raw: Record<string, unknown>,
): Promise<ToolResult> {
  const call = PreviewCall(raw);
  if (call instanceof type.errors) return refused(call.summary);
  if (call.stop) {
    await session.project.record({
      type: "values.saved",
      values: { [RUN_VALUE]: null, [ADDRESS_VALUE]: null },
    });
    const state = await session.preview.keepAlive();
    return shown(session, "Cleared. ", state);
  }
  if (call.run !== undefined) {
    const extraPorts =
      typeof call.extraPorts === "string"
        ? call.extraPorts.split(",").map((name) => name.trim())
        : (call.extraPorts ?? []);
    const given = {
      command: call.run,
      port: call.port ?? "PORT",
      extraPorts,
      ...(call.folder === undefined ? {} : { folder: call.folder }),
    };
    const run = savedRun(
      session.project.data.values[RUN_VALUE],
      call.target === undefined
        ? given
        : { targets: { [call.target]: given }, shown: call.target },
    );
    if (typeof run === "string") return refused(run);
    if ((await appFiles(session.appFolder)).length === 0)
      return refused(
        "app/ is empty; the run command runs there, so put the app in app/ first.",
      );
    await session.project.record({
      type: "values.saved",
      values: { [RUN_VALUE]: run, [ADDRESS_VALUE]: null },
    });
    const state = await session.preview.keepAlive();
    return shown(
      session,
      "Declared; Builder starts it whenever someone opens the preview, after restarts too. ",
      state,
    );
  }
  if (call.target !== undefined) {
    const { targets } = runTargets(session.project.data.values[RUN_VALUE]);
    if (!Object.hasOwn(targets, call.target))
      return refused(
        `No target ${call.target}; the project runs ${Object.keys(targets).join(", ") || "none"}.`,
      );
    await session.project.record({
      type: "values.saved",
      values: {
        [RUN_VALUE]: { targets, shown: call.target },
        [ADDRESS_VALUE]: null,
      },
    });
    const state = await session.preview.keepAlive();
    return shown(session, `Showing ${call.target}. `, state);
  }
  if (call.address !== undefined) {
    const address = addressOf(call.address);
    if (!address)
      return refused(
        `${String(call.address)} is not a port or an http address.`,
      );
    if (!(await answers(address)))
      return refused(
        `Nothing answers at ${address.href} from Builder. Start the app listening on 127.0.0.1 or 0.0.0.0, then declare it.`,
      );
    await session.project.record({
      type: "values.saved",
      values: { [ADDRESS_VALUE]: address.href, [RUN_VALUE]: null },
    });
    return shown(session);
  }
  return shown(session);
}

const SEVERAL_APPS = {
  target: {
    type: "string",
    description:
      "For a project that holds several apps, such as web and watch: with --run, the one it declares beside the others; alone, the one the Preview shows.",
  },
  folder: {
    type: "string",
    description:
      "For --run with --target: that app's own folder in app/, such as apps/watch.",
  },
};

export function previewCommand(session: SessionContext): HostTool {
  return {
    name: "preview",
    description:
      "Shows the project's app in the person's Preview once it runs: --run \"<command>\" for an app in app/, or a port or address already running.\n" +
      'With --run "<command>" Builder starts the app itself from app/ whenever someone opens the preview, giving the command a free port in $PORT (or the variable --port names, and one each in --extraPorts); use that for an app that lives in app/, so it opens without you. ' +
      "With a port or address alone it shows an app already running there. No argument shows what is declared and whether it answers; --stop clears it.",
    get inputSchema() {
      return {
        type: "object",
        properties: {
          address: {
            type: "string",
            description:
              "A port, such as 4187, or an http address where the app already runs.",
          },
          stop: { type: "boolean", description: "Clear the declared app." },
          run: {
            type: "string",
            description: "The command that serves the app, run in app/.",
          },
          port: {
            type: "string",
            description:
              "For --run: the environment variable the command reads its port from. Default PORT.",
          },
          extraPorts: {
            type: "string",
            description:
              "For --run: other variables that each get a free port, as A,B.",
          },
          // Read at each call, so they show once the project says which kinds of screen it is for.
          ...(savedFormFactors(session.project.data.values[FORM_FACTOR])
            .length > 0
            ? SEVERAL_APPS
            : {}),
        },
      };
    },
    run: (input) => previewCall(session, input),
  };
}
