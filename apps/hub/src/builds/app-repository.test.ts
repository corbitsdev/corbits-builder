import { afterAll, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import git from "isomorphic-git";
import {
  createAppRepository,
  EDIT,
  type AppPushAccess,
} from "./app-repository.ts";

const roots: string[] = [];
afterAll(() =>
  Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))),
);

// A repository over an app workspace whose every push access request is answered by access, so
// a version fails, or waits, before it touches git.
async function repository(access: () => Promise<AppPushAccess>) {
  const root = await mkdtemp(join(tmpdir(), "sb-app-repository-"));
  roots.push(root);
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  await writeFile(join(workspace, "package.json"), "{}");
  return createAppRepository({
    workspace,
    access,
    revoke: async () => undefined,
    sign: async () => "",
  });
}

// Push access that fails with each reason in turn, once its release is called; requested settles
// once a request waits on its release.
function held() {
  const releases: (() => void)[] = [];
  let waiting = Promise.withResolvers<void>();
  let requests = 0;
  return {
    access: () =>
      new Promise<never>((_, reject) => {
        requests += 1;
        const reason = `refused ${String(requests)}`;
        releases.push(() => reject(new Error(reason)));
        waiting.resolve();
      }),
    release: () => {
      releases.shift()?.();
      if (releases.length === 0) waiting = Promise.withResolvers<void>();
    },
    requested: () => waiting.promise,
    requests: () => requests,
  };
}

const live = () => new AbortController().signal;

test("a check's failed version is told by versionChecked alone", async () => {
  const app = await repository(async () => {
    throw new Error("refused");
  });

  expect(await app.versionChecked(live())).toEqual({
    failure: "refused",
    stopped: false,
  });
  expect(app.unheard()).toBeUndefined();
});

test("a check the tool stops waiting on leaves its failure for the next tool result", async () => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", record);
  try {
    const push = held();
    const app = await repository(push.access);
    const stop = new AbortController();
    const waiting = app.versionChecked(stop.signal);
    await push.requested();
    stop.abort(new Error("tool stopped"));

    await expect(waiting).rejects.toThrow("tool stopped");
    push.release();
    await app.idle();
    expect(app.unheard()).toContain("refused 1");
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", record);
  }
});

test("a check while the repository closes is not reported as saved", async () => {
  const push = held();
  const app = await repository(push.access);
  app.schedule(EDIT);
  await push.requested();
  const closing = app.close(AbortSignal.timeout(2000));

  expect(await app.versionChecked(live())).toEqual({
    failure: expect.stringMatching(/^app_repository_closing:/),
    stopped: true,
  });
  push.release();
  await closing;
});

test("an edit after a queued check joins it, and the check waits for that one version", async () => {
  const push = held();
  const app = await repository(push.access);
  app.schedule(EDIT);
  await push.requested();
  const checked = app.versionChecked(live());
  app.schedule(EDIT);
  push.release();
  await push.requested();
  push.release();

  expect((await checked)?.failure).toBe("refused 2");
  expect(push.requests()).toBe(2);
});

async function attachedRepository(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "sb-app-repository-attached-"));
  roots.push(root);
  const workspace = join(root, "workspace");
  const gitdir = join(root, "app.git");
  await mkdir(workspace);
  for (const [name, content] of Object.entries(files))
    await writeFile(join(workspace, name), content);
  await git.init({ fs, dir: workspace, gitdir, defaultBranch: "main" });
  const emptyTree = await git.writeTree({ fs, gitdir, tree: [] });
  const identity = {
    name: "Test",
    email: "test@example.com",
    timestamp: 1_700_000_000,
    timezoneOffset: 0,
  };
  const genesis = await git.commit({
    fs,
    gitdir,
    ref: "refs/heads/main",
    tree: emptyTree,
    author: identity,
    committer: identity,
    message: "Genesis\n",
  });
  await git.writeRef({
    fs,
    gitdir,
    ref: "refs/remotes/origin/main",
    value: genesis,
    force: true,
  });
  const app = createAppRepository({
    workspace,
    access: async () => ({
      path: "/git",
      url: "http://127.0.0.1/git",
      secret: "token",
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      author: { name: "Builder", email: "builder@example.com" },
      runId: "run-1",
    }),
    revoke: async () => undefined,
    sign: async () =>
      "-----BEGIN SSH SIGNATURE-----\n-----END SSH SIGNATURE-----",
  });
  return { app, workspace, gitdir };
}

test("unchanged files are not re-hashed and each edit walks the tree once", async () => {
  const { app, workspace } = await attachedRepository({
    "a.txt": "alpha",
    "b.txt": "beta",
    "c.txt": "gamma",
  });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  const blobSpy = spyOn(git, "writeBlob");
  const ignoredSpy = spyOn(git, "isIgnored");
  try {
    // Wait past the 1s racy-clean metadata window before warming the cache so untouched seed files
    // are safely cacheable on subsequent snapshots.
    await Bun.sleep(1_050);
    // Initial version hashes all 3 files in a single walk (3 isIgnored calls, not 6).
    app.schedule("Start");
    await app.idle();
    expect(blobSpy).toHaveBeenCalledTimes(3);
    expect(ignoredSpy).toHaveBeenCalledTimes(3);

    // No-op schedule walks once and hashes 0 files.
    blobSpy.mockClear();
    ignoredSpy.mockClear();
    app.schedule(EDIT);
    await app.idle();
    expect(blobSpy).toHaveBeenCalledTimes(0);
    expect(ignoredSpy).toHaveBeenCalledTimes(3);

    // Modifying 1 file walks once and hashes only that 1 file.
    blobSpy.mockClear();
    ignoredSpy.mockClear();
    await writeFile(join(workspace, "b.txt"), "beta-updated");
    app.schedule(EDIT);
    await app.idle();
    expect(blobSpy).toHaveBeenCalledTimes(1);
    expect(ignoredSpy).toHaveBeenCalledTimes(3);
  } finally {
    pushSpy.mockRestore();
    blobSpy.mockRestore();
    ignoredSpy.mockRestore();
  }
});

test("finish-check staleness detection catches post-check edits without re-hashing unchanged files", async () => {
  const { app, workspace, gitdir } = await attachedRepository({
    "a.txt": "alpha",
    "b.txt": "beta",
    "c.txt": "gamma",
  });
  let releasePush: (() => void) | undefined;
  const pushStarted = Promise.withResolvers<void>();
  let holdNextPush = false;
  const pushSpy = spyOn(git, "push").mockImplementation(async () => {
    if (holdNextPush) {
      holdNextPush = false;
      pushStarted.resolve();
      await new Promise<void>((resolve) => {
        releasePush = resolve;
      });
    }
    return { ok: true, error: null, refs: {} };
  });
  const blobSpy = spyOn(git, "writeBlob");
  try {
    // Wait past the 1s racy-clean metadata window before warming the cache so untouched seed files
    // are safely cacheable on subsequent snapshots.
    await Bun.sleep(1_050);
    // Seed initial version and warm the blob cache.
    app.schedule("Start");
    await app.idle();
    expect(blobSpy).toHaveBeenCalledTimes(3);

    // 1. Clean passing check: commits with "Check passed" and hashes only the changed file.
    blobSpy.mockClear();
    await writeFile(join(workspace, "a.txt"), "alpha-v2");
    expect(await app.versionChecked(live())).toBeUndefined();
    expect(blobSpy).toHaveBeenCalledTimes(1);
    const cleanHead = await git.resolveRef({
      fs,
      gitdir,
      ref: "refs/heads/main",
    });
    const cleanCommit = await git.readCommit({ fs, gitdir, oid: cleanHead });
    expect(cleanCommit.commit.message).toStartWith("Check passed:");

    // 2. Post-check edit: hold an in-flight push, call versionChecked (capturing check-time
    //    fingerprint), then modify c.txt on disk before the queued check runs.
    holdNextPush = true;
    await writeFile(join(workspace, "b.txt"), "beta-v2");
    await Bun.sleep(1_050);
    app.schedule(EDIT);
    await pushStarted.promise;

    blobSpy.mockClear();
    const checking = app.versionChecked(live());
    // Wait a tick so versionChecked captures the pre-edit fingerprint, then mutate c.txt on disk.
    await Bun.sleep(25);
    await writeFile(join(workspace, "c.txt"), "gamma-post-check");
    releasePush?.();
    expect(await checking).toBeUndefined();

    // Only c.txt was re-hashed (a.txt and b.txt stayed cached), and the commit fell back to Edit.
    expect(blobSpy).toHaveBeenCalledTimes(1);
    const staleHead = await git.resolveRef({
      fs,
      gitdir,
      ref: "refs/heads/main",
    });
    const staleCommit = await git.readCommit({ fs, gitdir, oid: staleHead });
    expect(staleCommit.commit.message).toStartWith("Edit:");
  } finally {
    pushSpy.mockRestore();
    blobSpy.mockRestore();
  }
});

test("same-size rewrite within the same timestamp tick never commits a stale cached blob", async () => {
  const { app, workspace, gitdir } = await attachedRepository({
    "target.txt": "aaaa",
    "sibling.txt": "1",
  });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  try {
    app.schedule("Start");
    await app.idle();

    // Immediately overwrite target.txt with the exact same byte length while its metadata sits
    // inside the racy-clean window, alongside a sibling change.
    await writeFile(join(workspace, "target.txt"), "bbbb");
    await writeFile(join(workspace, "sibling.txt"), "2");
    app.schedule(EDIT);
    await app.idle();

    const head = await git.resolveRef({
      fs,
      gitdir,
      ref: "refs/heads/main",
    });
    const { blob } = await git.readBlob({
      fs,
      gitdir,
      oid: head,
      filepath: "target.txt",
    });
    expect(new TextDecoder().decode(blob)).toBe("bbbb");
  } finally {
    pushSpy.mockRestore();
  }
});
