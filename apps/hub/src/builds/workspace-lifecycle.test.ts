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
import { createSandboxOpener } from "./workspace-lifecycle.ts";

async function withCopyOpener(
  interrupted: boolean,
  fn: (ctx: {
    dataDir: string;
    signal: AbortSignal;
    closed: WorkspaceLease[];
    sandboxes: ReturnType<typeof createSandboxOpener<WorkspaceLease>>;
    call: () => Promise<WorkspaceLease>;
  }) => Promise<void>,
) {
  const dataDir = await realpath(
    await mkdtemp(join(tmpdir(), "builder-sandbox-opener-")),
  );
  try {
    const root = projectWorkspaceRoot(dataDir, "project");
    const signal = new AbortController().signal;
    const lease = (run: string) =>
      leaseProjectWorkspace({ root, run, writerWaitMs: 0, signal });
    await lease("first");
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
      interrupted: () => interrupted,
      dispose: async (sandbox) => {
        closed.push(sandbox);
      },
    });
    const call = () =>
      sandboxes.duringCall(signal, () => sandboxes.open(signal));
    await fn({ dataDir, signal, closed, sandboxes, call });
  } finally {
    await releaseProjectWorkspace("first", false);
    await releaseProjectWorkspace("second", false);
    await rm(dataDir, { recursive: true, force: true });
  }
}

test("a run that reads a copy keeps its sandbox while another run writes or a call of its own is in flight, and then has it closed and one opened on the workspace", () =>
  withCopyOpener(
    false,
    async ({ dataDir, signal, closed, sandboxes, call }) => {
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
    },
  ));

test("a call stopped in a sandbox on a copy does not mark the workspace the run writes later, and one stopped in the sandbox on the workspace does", () =>
  withCopyOpener(true, async ({ sandboxes, call }) => {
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
  }));
