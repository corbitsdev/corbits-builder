import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { publishFolder } from "./release.ts";
import { appTar } from "./release-archive.ts";
import { BUN } from "./runtime.ts";
import { SCRIPT_NAMES, serverScript, type ScriptName } from "./scripts.ts";

// The scripts run as root on Debian or Ubuntu, with GNU coreutils and util-linux; elsewhere they
// are only parsed.
const linux =
  process.platform === "linux" &&
  Bun.which("flock") !== null &&
  Bun.which("timeout") !== null;

const PROJECT = "00000000-0000-4000-8000-000000000001";

test("every script parses as sh", () => {
  for (const name of SCRIPT_NAMES) {
    const parsed = Bun.spawnSync(["sh", "-n", "-c", serverScript(name)]);
    expect({ name, exit: parsed.exitCode }).toEqual({ name, exit: 0 });
  }
});

// One stub of each system command the scripts change the machine with, recording what it was asked
// in the state folder: the service answers once it is started on a release whose start command
// says serve, and a release whose start says crash writes to the data before it fails, as an app
// that migrates its database and then dies would.
function stubs(at: string, root: string, state: string) {
  const real = (name: string) => {
    const found = Bun.which(name);
    if (found === null) throw new Error(`${name} is missing`);
    return found;
  };
  const files: Record<string, string> = {
    systemctl: `
echo "$*" >>"${state}/systemctl"
case $1 in
  is-active) exec test -f "${state}/active" ;;
  stop) rm -f "${state}/active" "${state}/answering" ;;
  disable) rm -f "${state}/active" "${state}/answering" ;;
  start | restart)
    touch "${state}/active"
    rm -f "${state}/answering"
    if grep -q serve "${root}/current/start" 2>/dev/null; then touch "${state}/answering"; fi
    if grep -q crash "${root}/current/start" 2>/dev/null; then touch "${root}/data/server/data/written-by-crash"; fi
    ;;
esac
exit 0`,
    runuser: `
while [ "$1" != -- ]; do shift; done
shift
exec "$@"`,
    useradd: "exit 0",
    id: "exit 0",
    chown: "exit 0",
    sleep: "exit 0",
    cp: `
if [ "$1" = -a ] && [ "$2" = "${root}/data" ]; then
  if [ -f "${state}/active" ]; then echo running >>"${state}/copied"; else echo stopped >>"${state}/copied"; fi
fi
exec ${real("cp")} "$@"`,
    mv: `
case $2 in "${root}/snapshots/"*) [ "$3" != "${root}/data" ] || [ ! -f "${state}/fail-restore" ] || exit 1 ;; esac
exec ${real("mv")} "$@"`,
    // A release's name starts with the time the clock file holds, when there is one.
    date: `
if [ "$*" = "-u +%Y%m%d%H%M%S%3N" ] && [ -f "${state}/clock" ]; then exec cat "${state}/clock"; fi
exec ${real("date")} "$@"`,
    df: `
if [ -f "${state}/free-kb" ]; then
  echo "Filesystem 1024-blocks Used Available Capacity Mounted on"
  echo "disk 1000000 0 $(cat "${state}/free-kb") 1% /"
  exit 0
fi
exec ${real("df")} "$@"`,
  };
  mkdirSync(at, { recursive: true });
  for (const [name, body] of Object.entries(files))
    writeFileSync(join(at, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

// The fixed places the scripts use, each moved under a temporary folder, with the stubs first on
// the scripts' PATH.
const moves = (base: string): [string, string][] => [
  ["PATH=/usr/local/sbin", `PATH=${base}/stubs:/usr/local/sbin`],
  ["/srv/builder", `${base}/srv/builder`],
  ["/opt/builder", `${base}/opt/builder`],
  [
    "/etc/systemd/system/builder-app.service",
    `${base}/etc/builder-app.service`,
  ],
  ["/etc/os-release", `${base}/etc/os-release`],
  ["/run/systemd/system", `${base}/run/systemd/system`],
  ["/proc/net/tcp", `${base}/proc/net/tcp`],
];

const moved = (text: string, base: string) =>
  moves(base).reduce((at, [from, to]) => at.replaceAll(from, to), text);

// The script as the tool sends it, with its fixed places moved. The places lib.sh sets are each set
// there exactly once, so a change to them fails here first.
function composed(name: ScriptName, base: string) {
  const text = serverScript(name);
  for (const line of [
    "PATH=/usr/local/sbin",
    "ROOT=/srv/builder\n",
    "BUN_HOME=/opt/builder\n",
    "UNIT_FILE=/etc/systemd/system/builder-app.service\n",
  ])
    expect(text.split(line).length).toBe(2);
  return moved(text, base);
}

type Report = Record<string, string>;

describe.skipIf(!linux)("the server scripts on a machine", () => {
  let base: string;
  let root: string;
  let state: string;
  let releases: number;

  beforeEach(() => {
    releases = 0;
    base = mkdtempSync(join(tmpdir(), "server-scripts-"));
    root = join(base, "srv/builder");
    state = join(base, "state");
    mkdirSync(state);
    mkdirSync(join(base, "etc"));
    writeFileSync(join(base, "etc/os-release"), 'ID=debian\nVERSION_ID="12"\n');
    mkdirSync(join(base, "run/systemd/system"), { recursive: true });
    stubs(join(base, "stubs"), root, state);
    // The runtime a prepared server has: here it only says whether the app answers.
    const runtime = `opt/builder/bun-${BUN.version}/bin`;
    mkdirSync(join(base, runtime), { recursive: true });
    writeFileSync(
      join(base, runtime, "bun"),
      `#!/bin/sh\n[ -f "${state}/answering" ]\n`,
      { mode: 0o755 },
    );
  });

  afterEach(() => rmSync(base, { recursive: true, force: true }));

  const start = (name: ScriptName, args: string[], stdin?: Uint8Array) =>
    Bun.spawn(["/bin/sh", "-c", composed(name, base), "builder", ...args], {
      stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
      stdout: "pipe",
      stderr: "ignore",
    });

  const finished = async (run: {
    stdout: ReadableStream<Uint8Array>;
    exited: Promise<number>;
  }): Promise<Report> => {
    const stdout = await new Response(run.stdout).text();
    await run.exited;
    return Object.fromEntries(
      stdout
        .split("\n")
        // A release's name is the server's time and a digest; a test reads it from current.
        .filter((line) => line.includes("=") && !/^(stage|release)=/.test(line))
        .map((line) => [
          line.slice(0, line.indexOf("=")),
          line.slice(line.indexOf("=") + 1),
        ]),
    );
  };

  const run = (name: ScriptName, args: string[], stdin?: Uint8Array) =>
    finished(start(name, args, stdin));

  const prepare = () => run("prepare", [PROJECT, BUN.version, "none"]);

  const app = (files: Record<string, string> = {}) =>
    appTar(
      new Map(
        Object.entries({ "package.json": "{}", ...files }).map(
          ([path, text]) => [path, new TextEncoder().encode(text)],
        ),
      ),
    );

  const releaseRun = async (
    options: {
      startCommand?: string;
      install?: string;
      seconds?: string;
      files?: Record<string, string>;
    } = {},
  ) =>
    start(
      "release",
      [
        PROJECT,
        options.seconds ?? "60",
        options.install ?? "true",
        "true",
        options.startCommand ?? "bun serve",
        "PORT",
        "server/data",
      ],
      // Each release differs from the one before unless the test gives the files.
      await app(options.files ?? { "release.txt": String(releases++) }),
    );

  const release = async (options: Parameters<typeof releaseRun>[0] = {}) =>
    finished(await releaseRun(options));

  const current = () => basename(readlinkSync(join(root, "current")));
  const kept = (path: string) => join(root, "data/server/data", path);
  const read = (path: string) => readFileSync(path, "utf8");

  test("a prepared server takes a release whose data folder is a link into the kept data, and what people entered survives the next one", async () => {
    expect(await prepare()).toEqual({ code: "ok" });

    expect(
      await release({ files: { "server/data/seed.txt": "seed" } }),
    ).toEqual({ code: "ok" });
    expect(read(kept("seed.txt"))).toBe("seed");
    expect(readlinkSync(join(root, "current/app/server/data"))).toBe(
      join(root, "data/server/data"),
    );
    writeFileSync(kept("entered.txt"), "entered");

    expect(await release({ files: { "server/data/seed.txt": "new" } })).toEqual(
      { code: "ok" },
    );
    const second = current();
    expect(read(kept("entered.txt"))).toBe("entered");
    expect(read(kept("seed.txt"))).toBe("seed");
    // The copy of the data was taken with the app stopped.
    expect(read(join(state, "copied"))).toBe("stopped\nstopped\n");
    expect(
      read(join(root, "snapshots", second, "server/data/entered.txt")),
    ).toBe("entered");
  });

  test("the same app with the same settings, running and answering, changes nothing, and a changed file or setting or an app that does not answer is released anew", async () => {
    await prepare();
    const files = { "index.ts": "a" };
    await release({ files });
    const first = current();
    rmSync(join(state, "systemctl"));
    expect(await release({ files })).toEqual({ unchanged: "yes", code: "ok" });
    expect(current()).toBe(first);
    expect(readdirSync(join(root, "releases"))).toEqual([first]);
    // Nothing was stopped, started or restarted.
    expect(read(join(state, "systemctl"))).not.toMatch(
      /^(stop|start|restart)/m,
    );

    const anew = async (options: Parameters<typeof release>[0]) => {
      const before = current();
      expect(await release(options)).toEqual({ code: "ok" });
      expect(current()).not.toBe(before);
    };
    await anew({ files: { "index.ts": "b" } });
    await anew({ files: { "index.ts": "b" }, install: "true; true" });
    rmSync(join(state, "answering"));
    await anew({ files: { "index.ts": "b" }, install: "true; true" });
  });

  test("a release that never answers puts back the release before and the data as it was, and a first one leaves nothing published", async () => {
    await prepare();
    expect(await release({ startCommand: "crash" })).toEqual({
      code: "did_not_start",
      rolled_back: "none",
    });
    expect(existsSync(join(root, "current"))).toBe(false);
    expect(readdirSync(join(root, "releases"))).toEqual([]);

    await release();
    const first = current();
    writeFileSync(kept("entered.txt"), "entered");

    expect(await release({ startCommand: "crash" })).toEqual({
      code: "did_not_start",
      rolled_back: "yes",
    });
    expect(current()).toBe(first);
    expect(read(kept("entered.txt"))).toBe("entered");
    expect(existsSync(kept("written-by-crash"))).toBe(false);
    expect(readdirSync(join(root, "releases"))).toEqual([first]);
    expect(existsSync(join(state, "answering"))).toBe(true);
  });

  test("a restore that fails keeps the copy of the data, puts the release before back and says it needs attention", async () => {
    await prepare();
    await release();
    const first = current();
    writeFileSync(kept("entered.txt"), "entered");

    writeFileSync(join(state, "fail-restore"), "");
    expect(await release({ startCommand: "crash" })).toEqual({
      code: "rollback_failed",
      rolled_back: "yes",
    });
    expect(current()).toBe(first);
    expect(read(kept("entered.txt"))).toBe("entered");
    const failing = readdirSync(join(root, "snapshots")).find(
      (name) => name !== first,
    );
    const copy = join(root, "snapshots", failing ?? "", "server/data");
    expect(read(join(copy, "entered.txt"))).toBe("entered");
    expect(existsSync(join(copy, "written-by-crash"))).toBe(false);
  });

  test("a second release while one runs is refused as busy, and the first completes", async () => {
    await prepare();
    // The first release's install says it began, then holds the server until the test lets it go.
    const began = join(state, "installing");
    const go = join(state, "go");
    const running = await releaseRun({
      install: `touch ${began}; until [ -f ${go} ]; do sleep 0.05; done`,
    });
    while (!existsSync(began)) await Bun.sleep(20);
    expect(await release()).toEqual({ code: "busy" });
    expect(await run("unpublish", [PROJECT])).toEqual({ code: "busy" });
    writeFileSync(go, "");
    expect(await finished(running)).toEqual({ code: "ok" });
  });

  test("a release whose connection is gone stops before it changes anything, and leaves the server free", async () => {
    await prepare();
    await release();
    const first = current();
    const gone = Bun.spawn(
      [
        "/bin/sh",
        "-c",
        'exec /bin/sh -c "$0" builder "$@" >&-',
        composed("release", base),
        PROJECT,
        "60",
        "true",
        "true",
        "bun serve",
        "PORT",
        "server/data",
      ],
      { stdin: new Blob([await app()]), stdout: "ignore", stderr: "ignore" },
    );
    await gone.exited;
    expect(current()).toBe(first);
    expect(readdirSync(join(root, "releases"))).toEqual([first]);
    expect(await release()).toEqual({ code: "ok" });
  });

  test("an install that runs past its time is stopped and reported, and the server takes the next release", async () => {
    await prepare();
    await release();
    const first = current();
    expect(await release({ install: "sleep 30", seconds: "1" })).toEqual({
      code: "build_timed_out",
      step: "install",
    });
    expect(current()).toBe(first);
    expect(await release({ install: "false" })).toEqual({
      code: "app_not_built",
      step: "install",
    });
    expect(await release()).toEqual({ code: "ok" });
  });

  test("a disk without room for a copy of the data refuses the release before anything is stopped or switched", async () => {
    await prepare();
    await release();
    const first = current();
    rmSync(join(state, "systemctl"));
    writeFileSync(join(state, "free-kb"), "1024");
    expect(await release()).toEqual({ code: "disk_full", disk_free_mb: "1" });
    expect(current()).toBe(first);
    expect(existsSync(join(state, "systemctl"))).toBe(false);
    expect(readdirSync(join(root, "releases"))).toEqual([first]);
  });

  test("pruning keeps the newest three releases and data copies, and never the one running", async () => {
    await prepare();
    const at = async (time: string) => {
      writeFileSync(join(state, "clock"), time);
      expect(await release()).toEqual({ code: "ok" });
      return current();
    };
    const fifth = await at("20261117100000005");
    const sixth = await at("20261117100000006");
    const seventh = await at("20261117100000007");
    // A release whose name sorts first, as one from a clock set back would.
    const earliest = await at("20261117100000001");
    expect(readdirSync(join(root, "releases")).sort()).toEqual([
      earliest,
      fifth,
      sixth,
      seventh,
    ]);
    // One cut off before it went live leaves its folder behind.
    mkdirSync(join(root, "releases", "20261117100000007-cutoff"));
    const latest = await at("20261117100000008");
    for (const folder of ["releases", "snapshots"])
      expect(readdirSync(join(root, folder)).sort()).toEqual([
        sixth,
        seventh,
        latest,
      ]);
    expect(current()).toBe(latest);
  });

  test("another project's server is refused, and unpublishing keeps the data", async () => {
    await prepare();
    await release();
    writeFileSync(kept("entered.txt"), "entered");
    const other = "00000000-0000-4000-8000-000000000002";
    expect(await run("prepare", [other, BUN.version, "none"])).toEqual({
      code: "other_app_present",
    });
    expect(await run("unpublish", [other])).toEqual({
      code: "other_app_present",
    });
    expect(await run("unpublish", [PROJECT])).toEqual({ code: "ok" });
    expect(existsSync(join(state, "active"))).toBe(false);
    expect(read(kept("entered.txt"))).toBe("entered");
    expect(await run("status", [PROJECT])).toMatchObject({
      holder: "this",
      running: "no",
      code: "ok",
    });
  });
  test("the check says whether the app can go on the server, and how ready the server is", async () => {
    const machine = Bun.spawnSync(["uname", "-m"]).stdout.toString().trim();
    const check = (project = PROJECT, pinned = machine) =>
      run("check", [project, BUN.version, pinned]);
    expect(await check()).toEqual({
      arch: machine,
      bun: "yes",
      prepared: "no",
      code: "ok",
    });
    await prepare();
    expect(await check()).toMatchObject({ prepared: "yes", code: "ok" });

    writeFileSync(
      join(base, "etc/os-release"),
      "ID=ubuntu\nVERSION_ID=18.04\n",
    );
    expect(await check()).toEqual({
      os: "ubuntu",
      os_version: "18.04",
      arch: machine,
      code: "unsupported_os",
    });
    writeFileSync(join(base, "etc/os-release"), 'ID=debian\nVERSION_ID="12"\n');

    expect(await check("00000000-0000-4000-8000-000000000002")).toEqual({
      code: "other_app_present",
    });
    // Something listens on port 80, which is the app only while its service runs.
    mkdirSync(join(base, "proc/net"), { recursive: true });
    writeFileSync(
      join(base, "proc/net/tcp"),
      "  sl  local_address rem_address   st\n   0: 00000000:0050 00000000:0000 0A\n",
    );
    expect(await check()).toEqual({ code: "port_80_taken" });
    writeFileSync(join(state, "active"), "");
    expect(await check()).toMatchObject({ code: "ok" });
    writeFileSync(join(state, "free-kb"), String(1000 * 1024));
    expect(await check()).toEqual({ disk_free_mb: "1000", code: "disk_full" });
  });

  test("publish.sh in the folder a release saves readies the server and releases the app, says whether it runs, takes it down, and reports a build that fails", async () => {
    const app = join(base, "app");
    const folder = join(app, "publish/server");
    const files = {
      "package.json": "{}",
      "server/data/seed.txt": "seed",
      ...Object.fromEntries(
        Object.entries(
          publishFolder(
            PROJECT,
            { host: "127.0.0.1", port: 22 },
            {
              install: "true",
              build: "true",
              start: "bun serve",
              port: "PORT",
              data: ["server/data"],
            },
          ),
        ).map(([path, text]) => [`publish/server/${path}`, text]),
      ),
    };
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(app, path)), { recursive: true });
      writeFileSync(join(app, path), text);
    }
    // ssh runs the command here, on the machine's places moved under the temporary folder, and
    // the app answers from outside.
    const sed = moves(base)
      .map(([from, to]) => `-e 's#${from}#${to}#g'`)
      .join(" ");
    writeFileSync(
      join(base, "ssh"),
      `#!/bin/sh\nshift\nexec /bin/sh -c "$(printf '%s' "$1" | sed ${sed})"\n`,
      { mode: 0o755 },
    );
    mkdirSync(join(base, "client"));
    writeFileSync(join(base, "client/curl"), "#!/bin/sh\nexit 0\n", {
      mode: 0o755,
    });
    const publish = async (...mode: string[]) => {
      const ran = Bun.spawn(["sh", join(folder, "publish.sh"), ...mode], {
        env: {
          ...process.env,
          SSH: join(base, "ssh"),
          PATH: `${join(base, "client")}:${process.env["PATH"]}`,
        },
        stdout: "pipe",
        stderr: "ignore",
      });
      return { report: await finished(ran), exit: await ran.exited };
    };

    expect(await publish()).toEqual({
      exit: 0,
      report: { code: "ok", url: "http://127.0.0.1/" },
    });
    const released = current();
    expect(read(kept("seed.txt"))).toBe("seed");
    expect(await publish("status")).toMatchObject({
      exit: 0,
      report: { holder: "this", running: "yes", answering: "yes", code: "ok" },
    });

    // .env wins over the settings Builder wrote.
    writeFileSync(join(folder, ".env"), "PUBLISH_BUILD=false\n");
    expect(await publish()).toMatchObject({
      exit: 1,
      report: { code: "app_not_built" },
    });
    expect(current()).toBe(released);

    expect(await publish("unpublish")).toMatchObject({
      exit: 0,
      report: { code: "ok" },
    });
    expect(existsSync(join(state, "active"))).toBe(false);
    expect(read(kept("seed.txt"))).toBe("seed");
  });
});
