import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  leaseProjectWorkspace,
  projectWorkspace,
  projectWorkspaceRoot,
  releaseProjectWorkspace,
  type WorkspaceLease,
} from "./project-workspace.ts";
import {
  createInstallQueue,
  createSandboxOpener,
} from "./workspace-lifecycle.ts";

// The record of what node_modules holds, as the starter keeps it: gone from when an install begins
// until one is done.
function installRecord() {
  let held = true;
  return {
    held: () => held,
    installs: {
      begin: async () => {
        held = false;
      },
      done: async () => {
        held = true;
      },
    },
  };
}

const succeeded = (installed: boolean) => installed;

test("an install that fails after another began leaves no record of what node_modules holds, though the other succeeds later", async () => {
  const record = installRecord();
  const install = createInstallQueue(() => record.installs);
  const slow = install(async () => {
    await Bun.sleep(50);
    return true;
  }, succeeded);
  const failing = install(async () => false, succeeded);

  await Promise.all([slow, failing]);

  expect(record.held()).toBe(false);
});

test("an install that throws lets the next one run, and only one that succeeded returns the record", async () => {
  const record = installRecord();
  const install = createInstallQueue(() => record.installs);
  const stopped = new Error("stopped");
  const thrown = install(async () => {
    throw stopped;
  }, succeeded);
  const afterThrown = install(async () => record.held(), succeeded);

  await expect(thrown).rejects.toBe(stopped);
  expect({
    heldWhileInstalling: await afterThrown,
    heldAfterFailure: record.held(),
    installed: await install(async () => true, succeeded),
    heldAfterSuccess: record.held(),
  }).toEqual({
    heldWhileInstalling: false,
    heldAfterFailure: false,
    installed: true,
    heldAfterSuccess: true,
  });
});

test("a run that reads a copy keeps its sandbox while another run writes or a call of its own is in flight, and then has it closed and one opened on the workspace", async () => {
  const dataDir = await realpath(
    await mkdtemp(join(tmpdir(), "builder-sandbox-opener-")),
  );
  try {
    const root = projectWorkspaceRoot(dataDir, "project");
    const signal = new AbortController().signal;
    const lease = (run: string) =>
      leaseProjectWorkspace({ root, run, writerWaitMs: 0, signal });
    await lease("first");
    // The lease a sandbox opened on stands for the sandbox.
    let held: WorkspaceLease | undefined;
    const closed: WorkspaceLease[] = [];
    const sandboxes = createSandboxOpener({
      start: async () => {
        held = await lease("second");
        return held;
      },
      lookAgain: () => {
        if (held?.mode === "read-only") return () => lease("second");
        return undefined;
      },
      interrupted: () => false,
      dispose: async (sandbox) => {
        closed.push(sandbox);
      },
    });

    const call = () =>
      sandboxes.duringCall(signal, () => sandboxes.open(signal));

    const copy = await call();
    const whileWritten = await call();
    const ending = Promise.withResolvers<void>();
    const inFlight = sandboxes.duringCall(signal, async () => {
      await ending.promise;
      return sandboxes.open(signal);
    });
    await releaseProjectWorkspace("first", false);
    const besideInFlight = await call();
    ending.resolve();
    const keptInFlight = await inFlight;
    const closedBefore = closed.length;
    // A turn's calls begin together.
    const [reopened, together] = await Promise.all([call(), call()]);

    expect({
      copy: copy.mode,
      kept: [whileWritten, besideInFlight, keptInFlight].map(
        (sandbox) => sandbox === copy,
      ),
      closedBefore,
      reopened: [reopened.mode, reopened.workspace],
      together: together === reopened,
      closed: closed.map((sandbox) => sandbox === copy),
    }).toEqual({
      copy: "read-only",
      kept: [true, true, true],
      closedBefore: 0,
      reopened: ["writable", projectWorkspace(dataDir, "project")],
      together: true,
      closed: [true],
    });
  } finally {
    await releaseProjectWorkspace("first", false);
    await releaseProjectWorkspace("second", false);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a call stopped in a sandbox on a copy does not mark the workspace the run writes later, and one stopped in the sandbox on the workspace does", async () => {
  const dataDir = await realpath(
    await mkdtemp(join(tmpdir(), "builder-sandbox-stopped-")),
  );
  try {
    const root = projectWorkspaceRoot(dataDir, "project");
    const signal = new AbortController().signal;
    const lease = (run: string) =>
      leaseProjectWorkspace({ root, run, writerWaitMs: 0, signal });
    await lease("first");
    let held: WorkspaceLease | undefined;
    const sandboxes = createSandboxOpener({
      start: async () => {
        held = await lease("second");
        return held;
      },
      lookAgain: () => {
        if (held?.mode === "read-only") return () => lease("second");
        return undefined;
      },
      // Every sandbox had a call stopped mid-work.
      interrupted: () => true,
      dispose: async () => undefined,
    });
    const call = () =>
      sandboxes.duringCall(signal, () => sandboxes.open(signal));

    const copy = await call();
    await releaseProjectWorkspace("first", false);
    const onWorkspace = await call();
    const afterCopyClosed = sandboxes.stoppedMidWork();
    await sandboxes.close(onWorkspace);

    expect({
      modes: [copy.mode, onWorkspace.mode],
      afterCopyClosed,
      afterWorkspaceClosed: sandboxes.stoppedMidWork(),
    }).toEqual({
      modes: ["read-only", "writable"],
      afterCopyClosed: false,
      afterWorkspaceClosed: true,
    });
  } finally {
    await releaseProjectWorkspace("first", false);
    await releaseProjectWorkspace("second", false);
    await rm(dataDir, { recursive: true, force: true });
  }
});
