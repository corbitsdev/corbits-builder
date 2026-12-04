import { type, type Type } from "arktype";
import {
  sshCredentialFailure,
  type SshCredentialFailure,
  type SshMediatedCredential,
} from "@intx/types";
import {
  BuilderUnavailable,
  type AppFiles,
  type RunHub,
} from "@corbits-builder/plugin/run-hub";
import {
  failed,
  type Outcome as PluginOutcome,
} from "@corbits-builder/plugin/tools";
import { declaredProduction, parsed } from "@corbits-builder/plugin";
import {
  PUBLISH_RELEASE,
  PublishRelease,
  TAKE_DOWN_VALUES,
  takeDownAgreed,
} from "@corbits-builder/publish-contract";
import { folderFiles, serverScript } from "./scripts.ts" with { type: "macro" };
import type { ScriptName } from "./scripts.ts";
import { appTar, type Production } from "./release-archive.ts";
import { BUN, bunBinary, isArch, sha256, type Arch } from "./runtime.ts";

// The codes a tool fails with. The agent's skills explain each one.
export const CODES = [
  "unreachable",
  "auth_failed",
  "host_key_changed",
  "address_refused",
  "server_timeout",
  "key_invalid",
  "unsupported_os",
  "port_80_taken",
  "disk_full",
  "other_app_present",
  "busy",
  "runtime_download_failed",
  "not_publishable",
  "app_not_saved",
  "builder_unavailable",
  "app_not_built",
  "build_timed_out",
  "did_not_start",
  "rollback_failed",
  "unreachable_from_outside",
  "unexpected",
  "not_agreed",
] as const;
export type Code = (typeof CODES)[number];

// A tool returns ok, or one code with a few typed fields. It never returns what the server printed.
export type Outcome = PluginOutcome<Code>;

/** The server, as Interchange's ssh credential reaches it: its address and one command at a time. */
export type Server = Pick<SshMediatedCredential, "address" | "exec">;

export type Deps = {
  server(): Promise<Server>;
  hub: RunHub;
  // Whether the URL gives any HTTP response to a request from where the tools run, outside the
  // server.
  answersFromOutside(url: string): Promise<boolean>;
  download(url: string): Promise<Uint8Array>;
  now(): Date;
  // The tool call's signal. Aborting it closes the connection, and that ends the script on the
  // server.
  signal: AbortSignal;
};

// An agent with no workspace has ten minutes for its whole run, model turns included. A tool call
// has no separate limit: the end of the run aborts it. A release stops itself well before that, so
// the agent has turns left to explain what happened.
const MINUTE = 60_000;
const RELEASE_LIMIT_MS = 7 * MINUTE;
// Three tries from outside, each up to ten seconds, three seconds apart.
const OUTSIDE_MS = 40_000;
// The release script's waits after the build: a minute for the new release to answer, a minute for
// the previous release after a roll-back, and time to copy the data and switch releases.
const SWITCH_MS = 3 * MINUTE;
// Less than this for the install and the build together is not worth starting.
const MIN_BUILD_MS = MINUTE;
const LIMITS = {
  check: MINUTE,
  // Writing the runtime, some 90 MB, to a server on a slow line.
  prepare: 3 * MINUTE,
  status: MINUTE,
  unpublish: 2 * MINUTE,
};
const MAX_OUTPUT_BYTES = 16_384;

const CONNECTION: Readonly<Partial<Record<SshCredentialFailure, Code>>> = {
  unreachable: "unreachable",
  auth_failed: "auth_failed",
  host_key_changed: "host_key_changed",
  address_refused: "address_refused",
  timeout: "server_timeout",
  invalid_secret: "key_invalid",
  invalid_origin: "key_invalid",
  address_mismatch: "key_invalid",
};

// The code for an ssh credential failure. Any other error, including a cancelled call, is not a
// connection failure, so it has no code here.
function connectionCode(error: unknown): Code | undefined {
  const failure = sshCredentialFailure(error);
  return failure === undefined ? undefined : CONNECTION[failure];
}

// The steps a script names where it stopped.
const Step = type.enumerated(
  "look",
  "prepare",
  "runtime",
  "unit",
  "release",
  "unpack",
  "data",
  "install",
  "build",
  "snapshot",
  "switch",
  "rollback",
  "prune",
  "status",
  "unpublish",
);
type Step = typeof Step.infer;

const YesNo = type("'yes' | 'no'");

// How any script ends without its own report: it stopped where it did not expect to, naming the
// step, or a parameter reached it in a shape the tool never sends. A script that stops part-way may
// have reported anything before it stopped, so the rest of that report is dropped.
const Stopped = type({ "+": "delete", code: "'unexpected'", "step?": Step }).or(
  { "+": "reject", code: "'invalid_parameter'" },
);
// What a script that changes the server reports while another such script holds the lock.
const Busy = type({ "+": "reject", code: "'busy'" });

// The server says whether the app can go on it. An ok names the processor, which is one of the
// processors it was sent.
const CheckReport = type({
  "+": "reject",
  code: "'ok'",
  arch: "string",
  bun: YesNo,
  prepared: YesNo,
})
  .or({
    "+": "reject",
    code: "'unsupported_os'",
    os: "string",
    os_version: "string",
    arch: "string",
  })
  .or({ "+": "reject", code: "'other_app_present' | 'port_80_taken'" })
  .or({
    "+": "reject",
    code: "'disk_full'",
    disk_free_mb: "string.integer.parse",
  });

const PrepareReport = type({
  "+": "reject",
  code: "'ok' | 'other_app_present' | 'runtime_mismatch'",
});

// Each step of a release before the app stops reports that it started; only the last one is kept.
// Once the server has named the release, it reports the name.
const releasing = {
  "+": "reject",
  "stage?": "'unpack' | 'data' | 'install' | 'build' | 'snapshot'",
  "release?": "string > 0",
} as const;
// unchanged says the server runs this very release already, so nothing was built or restarted.
const ReleaseReport = type({
  ...releasing,
  code: "'ok'",
  "unchanged?": "'yes'",
})
  .or({
    ...releasing,
    code: "'app_not_built' | 'build_timed_out'",
    step: "'install' | 'build'",
  })
  .or({
    ...releasing,
    code: "'disk_full'",
    disk_free_mb: "string.integer.parse",
  })
  .or({
    ...releasing,
    code: "'did_not_start' | 'rollback_failed'",
    rolled_back: "'yes' | 'no' | 'none'",
  })
  .or({ "+": "reject", code: "'other_app_present'" });

// What the server runs is reported only when it holds this project's app.
const StatusReport = type({
  "+": "reject",
  code: "'ok'",
  holder: "'none' | 'other'",
}).or({
  "+": "reject",
  code: "'ok'",
  holder: "'this'",
  "release?": "string > 0",
  running: YesNo,
  answering: YesNo,
});

const UnpublishReport = type({
  "+": "reject",
  code: "'ok' | 'other_app_present'",
});

/**
 * A server script: its text, the step it names when it stops without saying where, whether it holds
 * the server's lock, and the one shape of what it reports.
 */
type Script<Report extends Type> = {
  text: string;
  step: Step;
  locks: boolean;
  report: Report;
};

const SCRIPTS = {
  check: {
    text: serverScript("check"),
    step: "look",
    locks: false,
    report: CheckReport,
  },
  prepare: {
    text: serverScript("prepare"),
    step: "prepare",
    locks: true,
    report: PrepareReport,
  },
  release: {
    text: serverScript("release"),
    step: "release",
    locks: true,
    report: ReleaseReport,
  },
  status: {
    text: serverScript("status"),
    step: "status",
    locks: false,
    report: StatusReport,
  },
  unpublish: {
    text: serverScript("unpublish"),
    step: "unpublish",
    locks: true,
    report: UnpublishReport,
  },
} satisfies Record<ScriptName, Script<Type>>;

// The key=value lines a script prints, the last value of a key winning. The rest of its output is
// ignored.
function fieldsOf(stdout: string) {
  const fields = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    const match = /^([a-z0-9_]+)=(.{0,200})$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined)
      fields.set(match[1], match[2]);
  }
  return Object.fromEntries(fields);
}

// Runs a script and checks its report against the script's shape. A report of any other shape is
// unexpected, so a misspelt key or a word outside the script's vocabulary never reads as an answer.
async function runScript<Report extends Type>(
  deps: Deps,
  server: Server,
  script: Script<Report>,
  args: readonly string[],
  timeoutMs: number,
  stdin?: Uint8Array,
): Promise<Report["infer"] | Outcome> {
  let stdout: string;
  try {
    // Builder signs in as root, so the script runs as root without asking for it.
    ({ stdout } = await server.exec(
      ["/bin/sh", "-c", script.text, "builder", ...args],
      {
        timeoutMs,
        maxOutputBytes: MAX_OUTPUT_BYTES,
        signal: deps.signal,
        ...(stdin === undefined ? {} : { stdin }),
      },
    ));
  } catch (error) {
    const code = connectionCode(error);
    if (code === undefined) throw error;
    return failed(code);
  }
  const fields = fieldsOf(stdout);
  const stopped = Stopped(fields);
  if (!(stopped instanceof type.errors))
    return failed("unexpected", {
      step:
        stopped.code === "unexpected"
          ? (stopped.step ?? script.step)
          : script.step,
    });
  if (script.locks && !(Busy(fields) instanceof type.errors))
    return failed("busy");
  const report = script.report(fields);
  if (report instanceof type.errors)
    return failed("unexpected", { step: script.step });
  return report;
}

// A report never has ok, which every outcome has.
const isOutcome = <Report extends object>(
  value: Report | Outcome,
): value is Outcome => "ok" in value;

type Facts = { arch: Arch; prepared: boolean; hasBun: boolean };

// A reported word the agent may read, or "unknown" when it is not a short plain word.
const word = (value: string) =>
  /^[A-Za-z0-9._-]{1,40}$/.test(value) ? value : "unknown";

// What the server runs and whether this project's app can go on it, or the code that says why not.
async function look(
  deps: Deps,
  server: Server,
  projectId: string,
): Promise<Facts | Outcome> {
  const report = await runScript(
    deps,
    server,
    SCRIPTS.check,
    [projectId, BUN.version, ...Object.keys(BUN.builds)],
    LIMITS.check,
  );
  if (isOutcome(report)) return report;
  switch (report.code) {
    case "unsupported_os":
      return failed(report.code, {
        os: word(report.os),
        version: word(report.os_version),
        arch: word(report.arch),
      });
    case "disk_full":
      return failed(report.code, { diskFreeMb: report.disk_free_mb });
    case "other_app_present":
    case "port_80_taken":
      return failed(report.code);
  }
  if (!isArch(report.arch)) return failed("unexpected", { step: "look" });
  return {
    arch: report.arch,
    prepared: report.prepared === "yes",
    hasBun: report.bun === "yes",
  };
}

const isFacts = (value: Facts | Outcome): value is Facts => !("ok" in value);

// Sets up the server for this project's app: a user, folders, the runtime and the service that
// runs the app. It skips what is done already, so it is safe to run again.
async function prepare(
  deps: Deps,
  server: Server,
  projectId: string,
  facts: Facts,
): Promise<Outcome | undefined> {
  let binary: Uint8Array | undefined;
  if (!facts.hasBun) {
    binary = await bunBinary(deps.download, facts.arch);
    if (binary === undefined) return failed("runtime_download_failed");
  }
  const report = await runScript(
    deps,
    server,
    SCRIPTS.prepare,
    [projectId, BUN.version, binary === undefined ? "none" : sha256(binary)],
    LIMITS.prepare,
    binary,
  );
  if (isOutcome(report)) return report;
  switch (report.code) {
    case "ok":
      return undefined;
    case "other_app_present":
      return failed(report.code);
    // The runtime that reached the server is not the one sent, so treat it as a failed download.
    case "runtime_mismatch":
      return failed("runtime_download_failed");
  }
}

// How the app runs in production, as the release script takes it, or undefined when the project
// does not say.
async function production(hub: RunHub) {
  const declared = declaredProduction(await hub.values(["stack.production"]));
  if (declared === undefined || declared instanceof type.errors)
    return undefined;
  return declared;
}

/** The address people open the app at: plain HTTP on the server's own address. */
function appUrl(address: Server["address"]) {
  const host = address.host.includes(":") ? `[${address.host}]` : address.host;
  return `http://${host}/`;
}

// Records the release, then checks whether people can open it. By now the release script has
// switched to the release and started it, so it is live whether or not it answers from outside.
// It is recorded first because only a recorded release is offered to be taken down.
async function recorded(
  deps: Deps,
  target: string,
  server: Server,
  version: string,
  at: Date,
): Promise<Outcome> {
  const url = appUrl(server.address);
  const published: PublishRelease = {
    target,
    url,
    version,
    at: at.toISOString(),
  };
  await deps.hub.record({ [PUBLISH_RELEASE]: published });
  if (!(await deps.answersFromOutside(url)))
    return failed("unreachable_from_outside", { url });
  // The release is recorded already; the person needs only the address.
  return { ok: true, url };
}

/**
 * The files of the publish folder a release saves into the app, by path: the settings as Builder
 * knows them, the Bun build pinned for each processor, and the files every app shares. With them,
 * publish.sh publishes the app as a release does, from wherever the app is.
 */
export function publishFolder(
  projectId: string,
  { host, port }: Server["address"],
  runs: Production,
): Record<string, string> {
  const bracketed = host.includes(":") ? `[${host}]` : host;
  // publish.sh reads a value literally to the end of its line, so none is quoted.
  const settings: [name: string, value: string, about: string][] = [
    [
      "PUBLISH_APP",
      projectId,
      "The id the server marks the app with. A server marked with another id is never changed.",
    ],
    [
      "PUBLISH_SERVER",
      port === 22 ? `root@${host}` : `ssh://root@${bracketed}:${port}`,
      "The server, as ssh reaches it: root@ and its address, or ssh://root@address:port when\nSSH listens on a port other than 22.",
    ],
    [
      "PUBLISH_INSTALL",
      runs.install,
      "How the app installs, run in its folder on the server.",
    ],
    ["PUBLISH_BUILD", runs.build, "How the app builds, after it installs."],
    ["PUBLISH_START", runs.start, "How the app starts."],
    [
      "PUBLISH_PORT",
      runs.port,
      "The variable the app reads its port from. It is set to 80.",
    ],
    [
      "PUBLISH_DATA",
      runs.data.join(" "),
      "The folders, space separated, where the app keeps what people enter. They stay on the\nserver from one release to the next.",
    ],
  ];
  const comment = (words: string) => words.replace(/^/gm, "# ");
  return {
    settings: `${[
      comment(
        "What publish.sh needs, as Builder last published the app. Builder writes this file when it\npublishes, so put a setting of your own, such as another server, in .env beside it; .env wins.",
      ),
      ...settings.map(
        ([name, value, about]) => `${comment(about)}\n${name}=${value}`,
      ),
    ].join("\n\n")}\n`,
    "bun.pins": [
      `BUN_VERSION=${BUN.version}`,
      `BUN_ARCHES=${Object.keys(BUN.builds).join(" ")}`,
      ...Object.entries(BUN.builds).map(
        ([arch, { asset, sha256: zip }]) => `BUN_${arch}=${asset} ${zip}`,
      ),
      "",
    ].join("\n"),
    ...folderFiles(),
  };
}

// The app to publish, with its publish folder. When saving the folder made a new version, the app
// is read again, so the files published and the version recorded come from one read. Saving never
// fails a release: when the hub refuses, as it does for an action that maintains no folder, or cannot
// answer, the app is published as saved.
async function withFolder(
  hub: RunHub,
  app: AppFiles,
  folder: Record<string, string>,
): Promise<AppFiles> {
  try {
    const saved = await hub.saveFolder(folder);
    if ("refused" in saved || saved.version === app.version) return app;
    return (await hub.source()) ?? app;
  } catch (error) {
    if (error instanceof BuilderUnavailable) return app;
    throw error;
  }
}

/**
 * Publishes the saved app to the server, setting the server up first if it is not ready for this
 * project. Once the server runs the release, records it under `target`, the publish target's
 * handle. If the server already runs the app as it is with the same production settings, records it
 * without a rebuild. Just before a release goes on the server, saves the publish folder into the app,
 * where the action's `maintainsFolder` says, so a copy of the app can publish itself.
 */
export async function release(target: string, deps: Deps): Promise<Outcome> {
  const deadline = performance.now() + RELEASE_LIMIT_MS;
  const runs = await production(deps.hub);
  if (runs === undefined) return failed("not_publishable");
  const app = await deps.hub.source();
  if (app === undefined) return failed("app_not_saved");
  const server = await deps.server();
  const projectId = await deps.hub.projectId();
  const facts = await look(deps, server, projectId);
  if (!isFacts(facts)) return facts;
  if (!facts.prepared) {
    const refused = await prepare(deps, server, projectId, facts);
    if (refused !== undefined) return refused;
  }
  const left = deadline - performance.now() - OUTSIDE_MS;
  const buildMs = left - SWITCH_MS;
  if (buildMs < MIN_BUILD_MS) return failed("server_timeout");
  const published = await withFolder(
    deps.hub,
    app,
    publishFolder(projectId, server.address, runs),
  );
  const at = deps.now();
  const report = await runScript(
    deps,
    server,
    SCRIPTS.release,
    [
      projectId,
      String(Math.floor(buildMs / 1000)),
      runs.install,
      runs.build,
      runs.start,
      runs.port,
      ...runs.data,
    ],
    left,
    await appTar(published.files),
  );
  if (isOutcome(report)) return report;
  // The server's output stays in its log under the release's name. The person needs neither the
  // output nor the release's name, so the agent gets neither. A release the server already ran is
  // recorded like a new one.
  switch (report.code) {
    case "ok":
      break;
    case "app_not_built":
    case "build_timed_out":
      return failed(report.code, { step: report.step });
    case "disk_full":
      return failed(report.code, { diskFreeMb: report.disk_free_mb });
    case "did_not_start":
    case "rollback_failed":
      return failed(report.code, { rolledBack: report.rolled_back });
    case "other_app_present":
      return failed(report.code);
  }
  return recorded(deps, target, server, published.version, at);
}

/** Whether the app is published on the server and answers, there and from outside. */
export async function status(deps: Deps): Promise<Outcome> {
  const server = await deps.server();
  const report = await runScript(
    deps,
    server,
    SCRIPTS.status,
    [await deps.hub.projectId()],
    LIMITS.status,
  );
  if (isOutcome(report)) return report;
  if (report.holder === "other") return failed("other_app_present");
  if (report.holder !== "this" || report.release === undefined)
    return { ok: true, state: "not_published" };
  if (report.running === "no") return { ok: true, state: "stopped" };
  if (report.answering === "no") return { ok: true, state: "not_answering" };
  const url = appUrl(server.address);
  return {
    ok: true,
    state: "running",
    url,
    answersFromOutside: await deps.answersFromOutside(url),
  };
}

/**
 * Takes the app down, keeping its data, and clears the recorded release for `target`. It runs only
 * while the person's go-ahead on the take-down screen still covers what is published now.
 */
export async function unpublish(target: string, deps: Deps): Promise<Outcome> {
  const values = await deps.hub.values(TAKE_DOWN_VALUES);
  if (!takeDownAgreed(values, target)) return failed("not_agreed");
  const report = await runScript(
    deps,
    await deps.server(),
    SCRIPTS.unpublish,
    [await deps.hub.projectId()],
    LIMITS.unpublish,
  );
  if (isOutcome(report)) return report;
  if (report.code === "other_app_present") return failed(report.code);
  if (parsed(PublishRelease(values[PUBLISH_RELEASE]))?.target === target)
    await deps.hub.record({ [PUBLISH_RELEASE]: null });
  return { ok: true };
}
