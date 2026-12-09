import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getLogger } from "@intx/log";
import { bundleFiles } from "@corbits-builder/schemas/app-files";
import type { AppScreen } from "@corbits-builder/schemas/installed-workflows";
import { liveAppWording } from "../config/live-app.ts";
import { writeBundle } from "../artifacts/design-tools.ts";
import { collectApp } from "../builds/app-snapshot.ts";
import { requestErrorMetadata } from "../request-error.ts";
import type { HostSource } from "./host.ts";
import { relayScreen, type Bytes, type ScreenLogin } from "./screen-relay.ts";

const log = getLogger(["corbits-builder", "hub", "live-app"]);
const BOOT_POLL_MS = 2_000;
const BOOT_TIMEOUT_MS = 180_000;
// The same grace as a web app: the workspace page says it is open every few seconds.
const GRACE_MS = 60_000;
const GUEST_APP_DIR = "app";
const LOG_LINES = 40;
const SHUTDOWN_WAIT_MS = 60_000;
const SWEEP_MS = 5_000;

export type ScreenState =
  | { state: "starting"; phase: "installing" | "starting"; log: string[] }
  | { state: "running" }
  | { state: "failed"; error: string; log: string[] };

type Preview = {
  vm: string;
  key: string;
  state: ScreenState;
  machine?: Bun.Subprocess<"ignore", "ignore", "ignore">;
  lastSeen: number;
};

// The project's current files, keyed so the same files are not built again.
type LiveAppSource = { key: string; source: HostSource };

const previewName = (projectId: string) =>
  `preview-${createHash("sha256").update(projectId).digest("hex").slice(0, 12)}`;

const tail = (output: string) => output.trim().split("\n").slice(-LOG_LINES);

async function tart(args: string[], stdin?: Uint8Array) {
  const child = Bun.spawn(["tart", ...args], {
    stdin: stdin ?? "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, output: stdout + stderr };
}

async function cloneOnce(image: string, vm: string) {
  const listed = await tart(["list", "--quiet"]);
  if (listed.output.split("\n").includes(vm)) return;
  const cloned = await tart(["clone", image, vm]);
  if (cloned.exitCode !== 0) throw new Error(cloned.output.trim());
}

async function reportExit(vm: string, machine: Bun.Subprocess) {
  const code = await machine.exited;
  log.info("The preview VM {vm} stopped with code {code}", { vm, code });
}

async function waitForGuest(vm: string) {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if ((await tart(["exec", vm, "true"])).exitCode === 0) return;
    await Bun.sleep(BOOT_POLL_MS);
  }
  throw new Error("preview_vm_boot_timeout");
}

// The app's files as a tar stream, from a build workspace or a saved bundle.
async function archive({ source }: LiveAppSource) {
  const files = bundleFiles(
    "files" in source ? source : await collectApp(source.dir),
  );
  const staging = await mkdtemp(join(tmpdir(), "preview-"));
  try {
    await writeBundle(staging, files);
    const tar = Bun.spawn(["tar", "-C", staging, "-cf", "-", "."], {
      stdout: "pipe",
    });
    return await new Response(tar.stdout).bytes();
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/**
 * Shows each open project's app whose stack.screen says it runs on a screen: one preview VM per
 * project, cloned from the operator's Tart image, with the project's current files built and opened
 * on the VM's screen by the declared command. The VM stops once no one has had the project open
 * for a short while; its screen reaches the browser through relay.
 */
export function createPreviewScreens(options: {
  image: string;
  login: ScreenLogin;
}) {
  const previews = new Map<string, Preview>();

  async function show(
    preview: Preview,
    source: LiveAppSource,
    screen: AppScreen,
  ) {
    const copied = await tart(
      [
        "exec",
        "-i",
        preview.vm,
        "/bin/sh",
        "-c",
        `rm -rf ~/${GUEST_APP_DIR} && mkdir ~/${GUEST_APP_DIR} && tar -xf - -C ~/${GUEST_APP_DIR}`,
      ],
      await archive(source),
    );
    if (copied.exitCode !== 0)
      throw new Error(`Copying the app failed: ${copied.output.trim()}`);
    preview.state = { state: "starting", phase: "starting", log: [] };
    const shown = await tart([
      "exec",
      preview.vm,
      "/bin/bash",
      "-lc",
      `cd ~/${GUEST_APP_DIR} && ${screen.command}`,
    ]);
    if (shown.exitCode !== 0) {
      preview.state = {
        state: "failed",
        error: liveAppWording.commandFailed(screen.command),
        log: tail(shown.output),
      };
      return;
    }
    preview.state = { state: "running" };
    log.info("The preview VM {vm} shows the app", { vm: preview.vm });
  }

  async function start(
    preview: Preview,
    source: LiveAppSource,
    screen: AppScreen,
    boot: Promise<void>,
  ) {
    try {
      await boot;
      await show(preview, source, screen);
    } catch (error) {
      log.warn("Starting the preview VM failed for {vm}", {
        vm: preview.vm,
        ...requestErrorMetadata(error),
      });
      preview.state = {
        state: "failed",
        error: error instanceof Error ? error.message : String(error),
        log: [],
      };
    }
  }

  async function bootMachine(preview: Preview) {
    await cloneOnce(options.image, preview.vm);
    const machine = Bun.spawn(["tart", "run", "--no-graphics", preview.vm], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    preview.machine = machine;
    void reportExit(preview.vm, machine);
    await waitForGuest(preview.vm);
  }

  function boot(projectId: string, source: LiveAppSource, screen: AppScreen) {
    const preview: Preview = {
      vm: previewName(projectId),
      key: source.key,
      state: { state: "starting", phase: "installing", log: [] },
      lastSeen: Date.now(),
    };
    previews.set(projectId, preview);
    void start(preview, source, screen, bootMachine(preview));
  }

  // Shut down from inside so the guest's disk is clean, then make sure the VM is gone.
  async function shutDown(preview: Preview) {
    const machine = preview.machine;
    if (!machine) return;
    await tart([
      "exec",
      preview.vm,
      "/bin/sh",
      "-c",
      "sync; sudo /sbin/shutdown -h now",
    ]);
    const timer = setTimeout(() => machine.kill(), SHUTDOWN_WAIT_MS);
    await machine.exited;
    clearTimeout(timer);
  }

  function stop(projectId: string) {
    const preview = previews.get(projectId);
    if (!preview) return;
    log.info("Stopping the preview VM {vm}", { vm: preview.vm });
    previews.delete(projectId);
    void shutDown(preview);
  }

  const sweep = setInterval(() => {
    for (const [projectId, preview] of previews)
      if (preview.lastSeen < Date.now() - GRACE_MS) stop(projectId);
  }, SWEEP_MS);
  sweep.unref();

  return {
    /** The project is open: its app shows on its preview VM from this source, started if it is not. */
    async keepAlive(
      projectId: string,
      source: LiveAppSource,
      screen: AppScreen,
    ) {
      const preview = previews.get(projectId);
      if (!preview) return boot(projectId, source, screen);
      preview.lastSeen = Date.now();
      if (preview.key === source.key || preview.state.state === "starting")
        return;
      preview.key = source.key;
      preview.state = { state: "starting", phase: "installing", log: [] };
      void start(preview, source, screen, Promise.resolve());
    },

    /** The project's screen as last seen, or undefined while it has no preview VM. */
    state: (projectId: string): ScreenState | undefined =>
      previews.get(projectId)?.state,

    /** Connects one browser to the project's running screen, or undefined while none runs. */
    relay(projectId: string, send: (bytes: Bytes) => void, closed: () => void) {
      const preview = previews.get(projectId);
      if (preview?.state.state !== "running") return undefined;
      return relayScreen(preview.vm, options.login, send, closed);
    },

    stop,
    async close() {
      clearInterval(sweep);
      const stopping = [...previews.values()].map(shutDown);
      previews.clear();
      await Promise.all(stopping);
    },
  };
}

export type PreviewScreens = ReturnType<typeof createPreviewScreens>;
