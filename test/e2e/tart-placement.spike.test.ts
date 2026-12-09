import type { Socket } from "bun";
import { expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { type } from "arktype";
import { sql } from "drizzle-orm";
import {
  call,
  CHECK_STACK_MS,
  execute,
  ok,
  openProject,
  results,
  say,
  turn,
  user,
} from "./support/scripted-project.ts";

// Runs only beside a running Orchard: SIDECAR_TART_IMAGE names the image it clones and
// SIDECAR_TART_BRIDGE_HOST is the host address guests reach. SIDECAR_TART_SPIKE_ORCHARD_DOWN=1
// points the hub at an Orchard address nobody answers. SIDECAR_TART_SPIKE_OUT names a folder the
// screenshot the hub stored is copied to.
const IMAGE = process.env["SIDECAR_TART_IMAGE"];
const BRIDGE = process.env["SIDECAR_TART_BRIDGE_HOST"];
const OUT = process.env["SIDECAR_TART_SPIKE_OUT"];
const ORCHARD_DOWN = process.env["SIDECAR_TART_SPIKE_ORCHARD_DOWN"] === "1";
const CLOSED_ORCHARD_URL = "http://127.0.0.1:9";
const ORCHARD_URL = "http://127.0.0.1:6120";
// SIDECAR_TART_SPIKE_HUB_IMAGE runs the hub from that image in Apple container instead of in process.
const HUB_IMAGE = process.env["SIDECAR_TART_SPIKE_HUB_IMAGE"];
const CONTAINER_HOST = "192.168.64.1";
const CONTAINER_MEMORY = "4G";
// A relay on the bridge in front of the e2e Postgres, which the Mac's firewall hides from containers.
const CONTAINER_DB_PORT =
  process.env["SIDECAR_TART_SPIKE_DB_RELAY_PORT"] ?? "15436";
// The test process's own settings, which mean nothing inside the container.
const HOST_ONLY = ["PATH", "HOME", "USER", "TMPDIR", "HUB_DATA_DIR"];
const INSTRUCTION = "Build the counter iOS app from the build plan.";
const REPORT =
  "The counter app builds for the iOS Simulator and screenshot.png shows it running.";
const DEVICE = "iPhone 16";
const SHELL_MS = 110_000;
const COUNTER_APP = `import SwiftUI

@main
struct MyApp: App {
    var body: some Scene {
        WindowGroup { ContentView() }
    }
}

struct ContentView: View {
    @State private var count = 0

    var body: some View {
        ZStack {
            Color.orange.ignoresSafeArea()
            VStack(spacing: 24) {
                Text("Built in a Tart guest").font(.title2)
                Text("Count: \\(count)").font(.largeTitle).bold()
                Button("Add one") { count += 1 }.buttonStyle(.borderedProminent)
            }
            .foregroundColor(.white)
        }
    }
}
`;
const BOOT = `xcrun simctl boot "${DEVICE}"; xcrun simctl bootstatus "${DEVICE}" -b | tail -1`;
const SHOOT = `xcrun simctl install "${DEVICE}" build/Build/Products/Debug-iphonesimulator/MyApp.app && xcrun simctl launch "${DEVICE}" dev.builder.MyApp && sleep 3 && xcrun simctl io "${DEVICE}" screenshot screenshot.png && xcrun simctl shutdown "${DEVICE}"`;
const CALLS = [
  "coder_file",
  "coder_build",
  "coder_boot",
  "coder_shot",
  "coder_check",
];
const POLL_MS = 250;
const WAIT_MS = 600_000;
const shell = (id: string, command: string, timeout = SHELL_MS) =>
  call(id, "run_shell", { command, timeout });

// The hub built from deploy/Dockerfile, run by Apple container: the Mac is 192.168.64.1 to it, and
// it is published on every host address so guests reach it at the bridge host.
async function serveInContainer(env: Record<string, string>) {
  const port = env["PORT"] ?? "";
  const given: Record<string, string> = {
    ...env,
    HOST: "0.0.0.0",
    DB_HOST: CONTAINER_HOST,
    DB_PORT: CONTAINER_DB_PORT,
    SIDECAR_TART_ORCHARD_URL: `http://${CONTAINER_HOST}:6120`,
  };
  for (const name of HOST_ONLY) delete given[name];
  const flags = Object.entries(given).flatMap(([key, value]) => [
    "-e",
    `${key}=${value}`,
  ]);
  const name = `cb-hub-spike-${port}`;
  // The coordinator's local sidecar alone wants 1 GiB free, Apple container's whole default.
  const run = [
    "container",
    "run",
    "-d",
    "-m",
    CONTAINER_MEMORY,
    "--name",
    name,
  ];
  const started = Bun.spawnSync(
    run
      .concat(["-p", `127.0.0.1:${port}:${port}`])
      .concat(flags)
      .concat([HUB_IMAGE ?? ""]),
    { stderr: "inherit" },
  );
  if (started.exitCode !== 0) throw new Error("hub_container_not_started");
  // Guests never reached Apple container's own publish on the bridge host, so this process relays.
  const relay = relayToLoopback(BRIDGE ?? "", Number(port));
  const ready = performance.now() + WAIT_MS;
  while (performance.now() < ready) {
    try {
      await fetch(`http://127.0.0.1:${port}/api/auth/ok`);
      break;
    } catch {
      await Bun.sleep(1000);
    }
  }
  return async () => {
    const logs = Bun.spawnSync(["container", "logs", name]);
    if (OUT !== undefined)
      await Bun.write(join(OUT, "hub-container.log"), logs.stdout);
    Bun.spawnSync(["container", "stop", name]);
    Bun.spawnSync(["container", "rm", name]);
    relay.stop(true);
  };
}

// Bytes still to be written to a socket while its buffer is full, and a client's bytes sent before
// its loopback peer opened.
type Relayed = {
  peer?: Socket<Relayed>;
  pending: Uint8Array[];
  early: Uint8Array[];
};

function flush(socket: Socket<Relayed>) {
  while (socket.data.pending.length > 0) {
    const [next] = socket.data.pending;
    if (!next) return;
    const written = socket.write(next);
    if (written < next.length) {
      socket.data.pending[0] = next.subarray(Math.max(written, 0));
      return;
    }
    socket.data.pending.shift();
  }
}

function send(socket: Socket<Relayed> | undefined, chunk: Uint8Array) {
  if (!socket) return;
  socket.data.pending.push(new Uint8Array(chunk));
  flush(socket);
}

// Forwards each connection on host:port to the same port on loopback.
function relayToLoopback(hostname: string, port: number) {
  return Bun.listen<Relayed>({
    hostname,
    port,
    socket: {
      open(client) {
        // What the client sends before loopback answers waits in early.
        client.data = { pending: [], early: [] };
        void Bun.connect<Relayed>({
          hostname: "127.0.0.1",
          port,
          socket: {
            open(server) {
              server.data = {
                peer: client,
                pending: client.data.early,
                early: [],
              };
              client.data.peer = server;
              flush(server);
            },
            data(server, chunk) {
              send(server.data.peer, chunk);
            },
            drain: flush,
            close(server) {
              server.data.peer?.end();
            },
          },
        });
      },
      data(client, chunk) {
        if (client.data.peer) {
          send(client.data.peer, chunk);
          return;
        }
        client.data.early.push(new Uint8Array(chunk));
      },
      drain: flush,
      close(client) {
        client.data.peer?.end();
      },
    },
  });
}

// What each guest's sidecar printed, from Orchard, before the hub's close deletes the guests.
async function saveGuestLogs(out: string) {
  const vms = type({ name: "string" })
    .array()
    .assert(await (await fetch(`${ORCHARD_URL}/v1/vms`)).json());
  for (const { name } of vms) {
    const events = await fetch(`${ORCHARD_URL}/v1/vms/${name}/events`);
    await Bun.write(join(out, `guest-${name}.json`), await events.text());
  }
}

// A closed hub leaves its guests running for the next start to find, as it leaves Docker sidecars;
// this test's hub never starts again, and a Mac runs at most two guests.
async function deleteLeftGuests() {
  const vms = type({ name: "string" })
    .array()
    .assert(await (await fetch(`${ORCHARD_URL}/v1/vms`)).json());
  for (const { name } of vms) {
    console.log(`SPIKE left guest ${name}`);
    await fetch(`${ORCHARD_URL}/v1/vms/${name}`, { method: "DELETE" });
  }
}

// The hub's app repository of record, by project, under its data folder.
async function storedScreenshot(dataDir: string) {
  const heads = new Bun.Glob("assets/app/*/.git/HEAD");
  for await (const head of heads.scan({ cwd: dataDir, dot: true })) {
    const shown = Bun.spawnSync([
      "git",
      `--git-dir=${join(dataDir, dirname(head))}`,
      "show",
      "main:screenshot.png",
    ]);
    if (shown.exitCode === 0) return shown.stdout;
  }
  return undefined;
}

test.skipIf(IMAGE === undefined || BRIDGE === undefined)(
  "spike: an iOS coder builds and screenshots its app in an Orchard guest and the hub stores both",
  async () => {
    const orchard: Record<string, string> = {};
    if (ORCHARD_DOWN) orchard["SIDECAR_TART_ORCHARD_URL"] = CLOSED_ORCHARD_URL;
    const project = await openProject({
      start: { idea: "I want an iOS counter app.", title: "Counter" },
      modelHostname: BRIDGE,
      ...(HUB_IMAGE !== undefined && { serve: serveInContainer }),
      environment: (port) => ({
        ...orchard,
        HOST: "0.0.0.0",
        WORKFLOW_DEFAULT_RETENTION_COMPLETED: "0s",
        WORKFLOW_DEFAULT_RETENTION_FAILED: "0s",
        // The local sidecar keeps the hub's loopback origin; guests call and clone at the host's address.
        SIDECAR_TART_HUB_API_ORIGIN: `http://${BRIDGE}:${String(port)}`,
        SIDECAR_TART_IMAGE: IMAGE ?? "",
        SIDECAR_TART_HUB_WS_URL: `ws://${BRIDGE}:${String(port)}/api/sidecars/ws`,
      }),
      runs: {
        coordinator: {
          role: "coordinator",
          turns: [
            turn(user("iOS counter"), say("Tell me when the plan is filed.")),
            turn(
              user("build it"),
              execute("c_ios", "coder", "build-ios", {
                instruction: INSTRUCTION,
              }),
            ),
            turn(
              results(ok("c_ios", "execute")),
              say("An iOS coder is building it."),
            ),
            turn(user(REPORT), say("The iOS coder finished.")),
          ],
        },
        coder: {
          role: "coder",
          turns: [
            turn(
              user(INSTRUCTION),
              call("coder_file", "write_file", {
                path: "Sources/MyApp.swift",
                content: COUNTER_APP,
              }),
            ),
            turn(
              results(ok("coder_file", "write_file")),
              shell("coder_build", "check-stack", CHECK_STACK_MS),
            ),
            turn(
              results(ok("coder_build", "run_shell", "check passed")),
              shell("coder_boot", BOOT),
            ),
            turn(
              results(ok("coder_boot", "run_shell")),
              shell("coder_shot", SHOOT),
            ),
            turn(
              results(ok("coder_shot", "run_shell")),
              call("coder_values", "report_values", {
                values: [{ name: "stack.language", value: "Swift" }],
              }),
            ),
            // The screenshot came after the first check, so the finish check runs once more.
            turn(
              results(ok("coder_values", "report_values")),
              shell("coder_check", "check-stack", CHECK_STACK_MS),
            ),
            turn(
              results(
                ok("coder_check", "run_shell", "The app is filed as version"),
              ),
              say(REPORT),
            ),
          ],
        },
      },
    });
    const rows = async (query: ReturnType<typeof sql>) => [
      ...(await project.hub.db.execute(query)),
    ];
    const allocations = () =>
      rows(
        sql`select a.provisioner_id, a.status, a.failure_code, a.failure_message, a.created_at, s.status as sidecar_status from sidecar_allocation a left join sidecar s on s.id = a.sidecar_id order by a.created_at`,
      );
    try {
      await project.heard("Tell me when the plan is filed.");
      const plan = await project.call("POST", `${project.path}/artifacts`, {
        kind: "build_plan",
        title: "Build plan",
        content:
          "## In short\nAn iOS counter app in Swift with one screen and a button.",
      });
      expect(plan.status).toBe(200);
      const asked = performance.now();
      await project.say("The plan is filed, build it.");
      let placed: number | undefined;
      const deadline = asked + WAIT_MS;
      while (performance.now() < deadline) {
        const found = await allocations();
        if (found.some((row) => row["provisioner_id"] === "tart"))
          placed ??= performance.now();
        const failed = found.find((row) => row["failure_message"] !== null);
        if (failed !== undefined) {
          console.log("SPIKE failed allocation", JSON.stringify(failed));
          break;
        }
        if (project.asked("coordinator") >= 4) break;
        const runs = await rows(
          sql`select id from workflow_run where status = 'failed'`,
        );
        if (runs.length > 0) break;
        await Bun.sleep(POLL_MS);
      }
      const finished = performance.now();
      for (const id of CALLS) {
        try {
          console.log(`SPIKE ${id}`, project.resultOf(id).text.slice(-1500));
        } catch (error) {
          console.log(`SPIKE ${id} not answered`, String(error));
        }
      }
      try {
        await project.until("the model's first failure", async () => true);
      } catch (error) {
        console.log("SPIKE model failure", String(error).slice(0, 3000));
      }
      console.log("SPIKE allocations", JSON.stringify(await allocations()));
      console.log(
        "SPIKE runs",
        JSON.stringify(
          await rows(
            sql`select id, status, failure_code, failure_message from workflow_run order by created_at`,
          ),
        ),
      );
      console.log(
        "SPIKE",
        JSON.stringify({
          messageToTartAllocationMs: placed && placed - asked,
          messageToReportMs: finished - asked,
          coderTurnsAsked: project.asked("coder"),
          coordinatorTurnsAsked: project.asked("coordinator"),
        }),
      );
      if (ORCHARD_DOWN) {
        console.log("SPIKE execute result", project.resultOf("c_ios").text);
        return;
      }
      expect(await project.values(["stack.starter", "stack.language"])).toEqual(
        { "stack.starter": "ios-app", "stack.language": "Swift" },
      );
      expect(project.resultOf("coder_check").text).toContain("check passed");
      // A hub in a container keeps its data inside it.
      if (HUB_IMAGE !== undefined) return;
      const dataDir = project.hub.env["HUB_DATA_DIR"];
      if (dataDir === undefined) throw new Error("hub_data_dir_missing");
      const screenshot = await storedScreenshot(dataDir);
      expect(screenshot?.subarray(1, 4).toString()).toBe("PNG");
      if (OUT !== undefined && screenshot !== undefined)
        await Bun.write(join(OUT, "stored-screenshot.png"), screenshot);
      await project.heard("The iOS coder finished.");
      // With no retention the hub destroys the guest as soon as the coder's run ends.
      const released = performance.now() + WAIT_MS;
      while (performance.now() < released) {
        const tart = (await allocations()).find(
          (row) => row["provisioner_id"] === "tart",
        );
        if (tart?.["status"] !== "allocated") break;
        await Bun.sleep(POLL_MS);
      }
      console.log("SPIKE after release", JSON.stringify(await allocations()));
    } finally {
      if (OUT !== undefined) await saveGuestLogs(OUT);
      await project.close();
      await deleteLeftGuests();
    }
  },
  1_200_000,
);
