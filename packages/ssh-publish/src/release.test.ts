import { expect, test } from "bun:test";
import { SshCredentialError } from "@corbits-builder/plugin/tools";
import {
  PUBLISH_RELEASE,
  PublishRelease,
} from "@corbits-builder/publish-contract";
import {
  release,
  status,
  unpublish,
  type Deps,
  type Outcome,
  type Server,
} from "./release.ts";
import { BUN } from "./runtime.ts";
import { SCRIPT_NAMES, serverScript, type ScriptName } from "./scripts.ts";

const PROJECT = "00000000-0000-4000-8000-000000000001";
// The handle of the place a vendor publishes to, which its releases are recorded under.
const TARGET = "vps";
const VERSION = "0123456789abcdef0123456789abcdef01234567";
// Whatever a server prints besides its report must never reach the agent.
const NOISE = "SERVER-PRINTED root:x:0:0 -----BEGIN OPENSSH PRIVATE KEY-----";

const PRODUCTION = {
  install: "bun install --frozen-lockfile",
  build: "bun run build",
  start: "bun run start",
  port: "PORT",
  data: ["server/data"],
};

// A release this target recorded, and the person's go-ahead on the take-down screen to take it down.
const RELEASED = {
  target: TARGET,
  url: "http://203.0.113.7/",
  version: VERSION,
  at: "2026-11-17T09:00:00.000Z",
};
const AGREED = {
  "publish.release": RELEASED,
  "publish.take-down": { target: TARGET, release: RELEASED.at },
};

const PREPARED = { arch: "x86_64", bun: "yes", prepared: "yes" };
// The saved app's version once a release saved its publish folder into it.
const SAVED_VERSION = "fedcba9876543210fedcba9876543210fedcba98";

// What each script reports on a server ready for this project, with nothing published on it yet.
const READY: Record<ScriptName, Record<string, string>> = {
  check: { ...PREPARED, code: "ok" },
  prepare: { code: "ok" },
  release: { code: "ok" },
  status: { code: "ok", holder: "this", running: "no", answering: "no" },
  unpublish: { code: "ok" },
};

const report = (fields: Record<string, string>) =>
  [
    NOISE,
    ...Object.entries(fields).map(([key, value]) => `${key}=${value}`),
    NOISE,
  ].join("\n");

type Ran = { script: ScriptName; args: string[]; stdin?: Uint8Array };

const SAVED = {
  "package.json": "{}",
  "server/src/index.ts": "export default {}",
};
// The folder the publish action of this test's target can write to.
const FOLDER = `publish/${TARGET}`;

// A server that answers each script with the report given for it, or fails as ssh fails. The hub
// holds the saved app, and saves a folder as a new version for a run whose action can write to one;
// with none it refuses, so the app is published as saved.
function setup(
  answers: Partial<Record<ScriptName, Record<string, string> | Error>>,
  values: Record<string, unknown> = { "stack.production": PRODUCTION },
  outside = true,
  writesTo?: string,
  address: Server["address"] = { host: "203.0.113.7", port: 22 },
) {
  const ran: Ran[] = [];
  const recorded: (PublishRelease | null)[] = [];
  const downloads: string[] = [];
  const savedFolders: Record<string, string>[] = [];
  let version = VERSION;
  const files = new Map(
    Object.entries(SAVED).map(([path, text]): [string, Uint8Array] => [
      path,
      new TextEncoder().encode(text),
    ]),
  );
  const deps: Deps = {
    server: async () => ({
      address,
      exec: async (argv, options) => {
        const [, , text = "", , ...args] = argv;
        const script = SCRIPT_NAMES.find((name) => text === serverScript(name));
        if (script === undefined) throw new Error("unknown script");
        ran.push({
          script,
          args,
          ...(options?.stdin === undefined
            ? {}
            : {
                stdin:
                  typeof options.stdin === "string"
                    ? new TextEncoder().encode(options.stdin)
                    : options.stdin,
              }),
        });
        const answer = answers[script] ?? READY[script];
        if (answer instanceof Error) throw answer;
        return {
          code: 0,
          stdout: report(answer),
          stderr: NOISE,
        };
      },
    }),
    hub: {
      projectId: async () => PROJECT,
      values: async (names) =>
        Object.fromEntries(names.map((name) => [name, values[name] ?? null])),
      saveFolder: async (folder) => {
        savedFolders.push(folder);
        if (writesTo === undefined) return { refused: "folder_not_writable" };
        for (const [path, text] of Object.entries(folder))
          files.set(`${writesTo}/${path}`, new TextEncoder().encode(text));
        version = SAVED_VERSION;
        return { version };
      },
      source: async () => ({ version, files }),
      build: async () => {
        throw new Error("a server publish never asks the hub to build");
      },
      serverKey: async () => {
        throw new Error("a server publish never asks the hub for a key");
      },
      heldServerKey: async () => {
        throw new Error("a server publish never asks the hub for a key");
      },
      bindServerKey: async () => {
        throw new Error("a server publish never asks the hub for a key");
      },
      revokeServerKey: async () => {
        throw new Error("a server publish never asks the hub for a key");
      },
      savedResult: async () => {
        throw new Error("a server publish never reads a saved result");
      },
      fileArtifact: async () => {
        throw new Error("a server publish never files an artifact");
      },
      record: async (values) => {
        const release = values[PUBLISH_RELEASE];
        recorded.push(release === null ? null : PublishRelease.assert(release));
      },
    },
    answersFromOutside: async () => outside,
    download: async (url) => {
      downloads.push(url);
      return new Uint8Array();
    },
    now: () => new Date("2026-11-17T10:00:00.000Z"),
    signal: new AbortController().signal,
  };
  return { deps, ran, recorded, downloads, savedFolders };
}

const noRawOutput = (outcome: Outcome) =>
  expect(JSON.stringify(outcome)).not.toContain("SERVER-PRINTED");

// The scripts that change the server ran: it was readied, or a release went on it.
const changed = (ran: readonly Ran[]) =>
  ran.filter(({ script }) => script === "prepare" || script === "release");

test("a server the check refuses, or that names a processor it was not asked about, is refused before anything changes, saying only typed facts", async () => {
  const refused = async (fields: Record<string, string>) => {
    const { deps, ran } = setup({ check: fields });
    const outcome = await release(TARGET, deps);
    noRawOutput(outcome);
    expect(changed(ran)).toEqual([]);
    return outcome;
  };
  const unsupported = { code: "unsupported_os", os: "centos", os_version: "9" };
  expect(await refused({ ...unsupported, arch: "x86_64" })).toEqual({
    ok: false,
    code: "unsupported_os",
    os: "centos",
    version: "9",
    arch: "x86_64",
  });
  expect(await refused({ ...unsupported, arch: "$(reboot)" })).toEqual({
    ok: false,
    code: "unsupported_os",
    os: "centos",
    version: "9",
    arch: "unknown",
  });
  expect(await refused({ code: "other_app_present" })).toEqual({
    ok: false,
    code: "other_app_present",
  });
  expect(await refused({ code: "port_80_taken" })).toEqual({
    ok: false,
    code: "port_80_taken",
  });
  expect(await refused({ code: "disk_full", disk_free_mb: "300" })).toEqual({
    ok: false,
    code: "disk_full",
    diskFreeMb: 300,
  });
  expect(await refused({ ...PREPARED, arch: "mips", code: "ok" })).toEqual({
    ok: false,
    code: "unexpected",
    step: "look",
  });
});

test("a release readies a server that is not ready for this project first, sending Bun only when the server lacks it and only the build Bun published", async () => {
  const fresh = setup({
    check: { ...PREPARED, bun: "no", prepared: "no", code: "ok" },
  });
  // The fake download is not the published build, so nothing is sent.
  expect(await release(TARGET, fresh.deps)).toEqual({
    ok: false,
    code: "runtime_download_failed",
  });
  expect(fresh.downloads).toHaveLength(1);
  expect(fresh.downloads[0]).toContain(`bun-v${BUN.version}/`);
  expect(changed(fresh.ran)).toEqual([]);

  const withBun = setup({
    check: { ...PREPARED, prepared: "no", code: "ok" },
  });
  expect(await release(TARGET, withBun.deps)).toMatchObject({ ok: true });
  expect(withBun.downloads).toEqual([]);
  expect(withBun.ran.find(({ script }) => script === "prepare")).toEqual({
    script: "prepare",
    args: [PROJECT, BUN.version, "none"],
  });

  const ready = setup({});
  expect(await release(TARGET, ready.deps)).toMatchObject({ ok: true });
  expect(changed(ready.ran).map(({ script }) => script)).toEqual(["release"]);
});

test("a server the runtime reached damaged, or that a prepare found taken, stops the release before it starts", async () => {
  const unprepared = { ...PREPARED, prepared: "no", code: "ok" };
  for (const [answer, expected] of [
    [
      { code: "runtime_mismatch" },
      { ok: false, code: "runtime_download_failed" },
    ],
    [{ code: "other_app_present" }, { ok: false, code: "other_app_present" }],
    [{ code: "busy" }, { ok: false, code: "busy" }],
    [
      { code: "unexpected", step: "unit" },
      { ok: false, code: "unexpected", step: "unit" },
    ],
    [{}, { ok: false, code: "unexpected", step: "prepare" }],
  ] as const) {
    const { deps, ran, recorded } = setup({
      check: unprepared,
      prepare: answer,
    });
    expect(await release(TARGET, deps)).toEqual(expected);
    expect(ran.map(({ script }) => script)).not.toContain("release");
    expect(recorded).toEqual([]);
  }
});

test("an app that does not say how it runs in production is refused before anything reaches the server", async () => {
  for (const production of [
    null,
    { ...PRODUCTION, port: "port" },
    { ...PRODUCTION, build: "bun run build\nreboot" },
    { ...PRODUCTION, data: ["../etc"] },
  ]) {
    const { deps, ran, recorded } = setup(
      {},
      { "stack.production": production },
    );
    expect(await release(TARGET, deps)).toEqual({
      ok: false,
      code: "not_publishable",
    });
    expect(ran).toEqual([]);
    expect(recorded).toEqual([]);
  }

  // A go-ahead for what this target holds never clears another target's release.
  const HELD = "2026-11-17T08:30:00.000Z";
  const elsewhere = setup(
    {},
    {
      "publish.release": { ...RELEASED, target: "cloud" },
      "publish.holding": { target: TARGET, place: "Example", since: HELD },
      "publish.take-down": { target: TARGET, holding: HELD },
    },
  );
  expect(await unpublish(TARGET, elsewhere.deps)).toEqual({ ok: true });
  expect(elsewhere.recorded).toEqual([]);
});

test("a release passes each production setting as its own argument, the time its install and build have, and the app as a tar of its files", async () => {
  const { deps, ran } = setup({});
  await release(TARGET, deps);
  const sent = ran.find(({ script }) => script === "release");
  const [project, seconds, ...rest] = sent?.args ?? [];
  expect(project).toBe(PROJECT);
  // Whole seconds, ending before the agent's ten-minute run does.
  expect(Number.isInteger(Number(seconds))).toBe(true);
  expect(Number(seconds)).toBeGreaterThan(0);
  expect(Number(seconds)).toBeLessThan(10 * 60);
  expect(rest).toEqual([
    "bun install --frozen-lockfile",
    "bun run build",
    "bun run start",
    "PORT",
    "server/data",
  ]);
  const files = await new Bun.Archive(sent?.stdin ?? new Uint8Array()).files();
  expect([...files.keys()].sort()).toEqual([
    "package.json",
    "server/src/index.ts",
  ]);
});

test("a release that fails records nothing and hands back only its code, never a server path, a release id or what the server printed", async () => {
  const log = "/srv/builder/logs/20261117100000000-0123456789ab.log";
  const cases: [Record<string, string>, Outcome][] = [
    [
      { code: "app_not_built", stage: "install", step: "install" },
      { ok: false, code: "app_not_built", step: "install" },
    ],
    [
      { code: "app_not_built", step: "build" },
      { ok: false, code: "app_not_built", step: "build" },
    ],
    [
      { code: "build_timed_out", step: "install" },
      { ok: false, code: "build_timed_out", step: "install" },
    ],
    [
      { code: "disk_full", disk_free_mb: "80" },
      { ok: false, code: "disk_full", diskFreeMb: 80 },
    ],
    [
      { code: "did_not_start", rolled_back: "yes" },
      { ok: false, code: "did_not_start", rolledBack: "yes" },
    ],
    [
      { code: "rollback_failed", rolled_back: "no" },
      { ok: false, code: "rollback_failed", rolledBack: "no" },
    ],
    [{ code: "busy" }, { ok: false, code: "busy" }],
    [
      { code: "unexpected", step: "snapshot", log },
      { ok: false, code: "unexpected", step: "snapshot" },
    ],
    [
      { code: "unexpected", step: "/srv/builder" },
      { ok: false, code: "unexpected", step: "release" },
    ],
    [
      { code: "something else" },
      { ok: false, code: "unexpected", step: "release" },
    ],
  ];
  for (const [answer, expected] of cases) {
    const { deps, recorded } = setup({ release: answer });
    const outcome = await release(TARGET, deps);
    expect(outcome).toEqual(expected);
    expect(JSON.stringify(outcome)).not.toMatch(/\/srv\/|20261117/);
    noRawOutput(outcome);
    expect(recorded).toEqual([]);
  }
});

test("a release is recorded once, by the tool, with the version the archive held, whether or not the internet can reach it, so it can be taken down", async () => {
  const answering = setup({});
  expect(await release(TARGET, answering.deps)).toEqual({
    ok: true,
    url: "http://203.0.113.7/",
  });
  expect(answering.recorded).toEqual([
    {
      target: TARGET,
      url: "http://203.0.113.7/",
      version: VERSION,
      at: "2026-11-17T10:00:00.000Z",
    },
  ]);

  const { deps, recorded } = setup(
    { release: { code: "ok" } },
    undefined,
    false,
  );
  expect(await release(TARGET, deps)).toEqual({
    ok: false,
    code: "unreachable_from_outside",
    url: "http://203.0.113.7/",
  });
  expect(recorded).toEqual([
    {
      target: TARGET,
      url: "http://203.0.113.7/",
      version: VERSION,
      at: "2026-11-17T10:00:00.000Z",
    },
  ]);
});

test("a release the server runs already, unchanged, is recorded like a new one", async () => {
  const { deps, recorded } = setup({
    release: {
      release: "20261117090000000-0123456789abcdef",
      unchanged: "yes",
      code: "ok",
    },
  });
  expect(await release(TARGET, deps)).toEqual({
    ok: true,
    url: "http://203.0.113.7/",
  });
  expect(recorded.map((each) => each?.version)).toEqual([VERSION]);
});

test("a report outside its script's vocabulary is refused as unexpected, never read as an answer", async () => {
  const running = {
    code: "ok",
    holder: "this",
    release: "20261117090000000-0123456789abcdef",
    answering: "yes",
  };
  for (const answer of [
    { ...running, runing: "yes" },
    { ...running, running: "true" },
    { ...running, running: "yes", code: "fine" },
  ]) {
    expect(await status(setup({ status: answer }).deps)).toEqual({
      ok: false,
      code: "unexpected",
      step: "status",
    });
  }

  for (const answer of [
    { code: "did_not_start", rolledback: "yes" },
    { code: "did_not_start", rolled_back: "true" },
  ]) {
    const { deps, recorded } = setup({ release: answer });
    expect(await release(TARGET, deps)).toEqual({
      ok: false,
      code: "unexpected",
      step: "release",
    });
    expect(recorded).toEqual([]);
  }

  const { deps, ran } = setup({
    check: { ...PREPARED, prepared: "true", code: "ok" },
  });
  expect(await release(TARGET, deps)).toEqual({
    ok: false,
    code: "unexpected",
    step: "look",
  });
  expect(changed(ran)).toEqual([]);
});

test("unpublish acts only on the person's go-ahead for the release recorded now, and clears it", async () => {
  const agreed = setup({}, AGREED);
  expect(await unpublish(TARGET, agreed.deps)).toEqual({ ok: true });
  expect(agreed.recorded).toEqual([null]);

  for (const answer of [
    null,
    { target: "cloud", release: RELEASED.at },
    { target: TARGET, release: "2026-11-17T08:00:00.000Z" },
  ]) {
    const { deps, ran, recorded } = setup(
      {},
      { ...AGREED, "publish.take-down": answer },
    );
    expect(await unpublish(TARGET, deps)).toEqual({
      ok: false,
      code: "not_agreed",
    });
    expect(ran).toEqual([]);
    expect(recorded).toEqual([]);
  }
});

test("a release saves the publish folder only once the server is ready for it, then publishes and records the app that holds it", async () => {
  const { deps, ran, recorded } = setup({}, undefined, true, FOLDER);
  expect(await release(TARGET, deps)).toMatchObject({ ok: true });
  const sent = ran.find(({ script }) => script === "release")?.stdin;
  const files = await new Bun.Archive(sent ?? new Uint8Array()).files();
  expect([...files.keys()].some((path) => path.startsWith(`${FOLDER}/`))).toBe(
    true,
  );
  expect(recorded.map((each) => each?.version)).toEqual([SAVED_VERSION]);

  for (const answers of [
    {
      check: new SshCredentialError("unreachable"),
    },
    {
      check: { ...PREPARED, prepared: "no", code: "ok" },
      prepare: { code: "other_app_present" },
    },
  ]) {
    const refused = setup(answers, undefined, true, FOLDER);
    expect(await release(TARGET, refused.deps)).toMatchObject({ ok: false });
    expect(refused.savedFolders).toEqual([]);
  }
});

test("the publish folder reaches the server on the port its address names, and the app is opened on the server's host", async () => {
  for (const [address, server, url] of [
    [
      { host: "203.0.113.7", port: 22 },
      "root@203.0.113.7",
      "http://203.0.113.7/",
    ],
    [
      { host: "203.0.113.7", port: 2222 },
      "ssh://root@203.0.113.7:2222",
      "http://203.0.113.7/",
    ],
    [
      { host: "2001:db8::7", port: 2222 },
      "ssh://root@[2001:db8::7]:2222",
      "http://[2001:db8::7]/",
    ],
    [
      { host: "2001:db8::7", port: 22 },
      "root@2001:db8::7",
      "http://[2001:db8::7]/",
    ],
  ] as const) {
    const { deps, savedFolders } = setup({}, undefined, true, FOLDER, address);
    expect(await release(TARGET, deps)).toEqual({ ok: true, url });
    expect(savedFolders[0]?.["settings"]).toContain(
      `PUBLISH_SERVER=${server}\n`,
    );
  }
});
