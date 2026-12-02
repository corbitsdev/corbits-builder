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
  type AppRepository,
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

const main = (gitdir: string) =>
  git.resolveRef({ fs, gitdir, ref: "refs/heads/main" });

// What git.fetch answers once the hub's main is at fetchHead.
const fetched = (fetchHead: string) => ({
  defaultBranch: "refs/heads/main",
  fetchHead,
  fetchHeadDescription: "",
});

const accessTo = (url: string) => async () => ({
  path: "/git",
  url,
  secret: "token",
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  author: { name: "Builder", email: "builder@example.com" },
  runId: "run-1",
});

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

async function attachedRepository(
  files: Record<string, string>,
  url = "http://127.0.0.1/git",
) {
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
  const open = () =>
    createAppRepository({
      workspace,
      access: accessTo(url),
      revoke: async () => undefined,
      sign: async () =>
        "-----BEGIN SSH SIGNATURE-----\n-----END SSH SIGNATURE-----",
    });
  return { app: open(), open, workspace, gitdir, genesis };
}

// A version the hub's main moved to that holds one file alone, as git.fetch answers it.
async function hubVersion(gitdir: string, parent: string, path = "hub.txt") {
  const identity = {
    name: "Hub",
    email: "hub@example.com",
    timestamp: 1_700_000_100,
    timezoneOffset: 0,
  };
  const fetchHead = await git.commit({
    fs,
    gitdir,
    ref: "refs/heads/hub",
    parent: [parent],
    tree: await git.writeTree({
      fs,
      gitdir,
      tree: [
        {
          mode: "100644",
          path,
          oid: await git.writeBlob({
            fs,
            gitdir,
            blob: new TextEncoder().encode("hub"),
          }),
          type: "blob",
        },
      ],
    }),
    author: identity,
    committer: identity,
    message: "Import\n",
  });
  return fetched(fetchHead);
}

// Stops a prepare while the hub holds its request, and waits for the hub to see that request end.
async function stopEndsRequest(open: (url: string) => Promise<AppRepository>) {
  const requested = Promise.withResolvers<void>();
  const ended = Promise.withResolvers<void>();
  const hub = Bun.serve({
    port: 0,
    fetch(request) {
      request.signal.addEventListener("abort", () => ended.resolve());
      requested.resolve();
      return new Promise<Response>(() => undefined);
    },
  });
  try {
    const app = await open(`http://127.0.0.1:${String(hub.port)}/git`);
    const stop = new AbortController();
    const preparing = app.prepare(stop.signal, false);
    await requested.promise;
    stop.abort(new Error("stopped"));

    await preparing;
    await ended.promise;
    expect(app.status().state).toBe("failed");
  } finally {
    await hub.stop(true);
  }
}

// Closes the repository while the git call that mock holds is under way, and checks that close
// returns only once that call settled.
async function closeWaitsFor(
  app: AppRepository,
  mock: (held: () => Promise<void>) => { mockRestore: () => void },
) {
  const started = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const spy = mock(async () => {
    started.resolve();
    await released.promise;
  });
  try {
    const preparing = app.prepare(live(), false);
    await started.promise;
    let closed = false;
    const close = async () => {
      await app.close(AbortSignal.timeout(20));
      closed = true;
    };
    const closing = close();
    await Bun.sleep(200);
    expect(closed).toBe(false);

    released.resolve();
    await closing;
    await preparing;
  } finally {
    spy.mockRestore();
  }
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

test("what the run before left unsaved stays for the next run, and is dropped only after a run that was interrupted, which keeps the installed packages", async () => {
  const { app, workspace, gitdir } = await attachedRepository({
    "a.txt": "saved",
  });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  const fetchSpy = spyOn(git, "fetch");
  try {
    app.schedule("Start");
    await app.idle();
    fetchSpy.mockResolvedValue(fetched(await main(gitdir)));
    await writeFile(join(workspace, "a.txt"), "unsaved");
    await writeFile(join(workspace, "stray.txt"), "unsaved");
    await mkdir(join(workspace, "node_modules", "left-pad"), {
      recursive: true,
    });
    await writeFile(
      join(workspace, "node_modules", "left-pad", "index.js"),
      "",
    );
    const held = () => ({
      files: fs.readdirSync(workspace).sort(),
      a: fs.readFileSync(join(workspace, "a.txt"), "utf8"),
      installed: fs.readdirSync(join(workspace, "node_modules")),
    });

    await app.prepare(live(), false);
    expect(held()).toEqual({
      files: ["a.txt", "node_modules", "stray.txt"],
      a: "unsaved",
      installed: ["left-pad"],
    });

    await app.prepare(live(), true);
    expect(held()).toEqual({
      files: ["a.txt", "node_modules"],
      a: "saved",
      installed: ["left-pad"],
    });
  } finally {
    pushSpy.mockRestore();
    fetchSpy.mockRestore();
  }
});

test("a kept workspace keeps versions the hub lacks while they build on its main, and becomes the hub's main once that moved another way", async () => {
  const { app, workspace, gitdir, genesis } = await attachedRepository({
    "a.txt": "local",
  });
  const pushSpy = spyOn(git, "push").mockRejectedValue(new Error("offline"));
  const fetchSpy = spyOn(git, "fetch");
  try {
    app.schedule("Start");
    await app.idle();
    const local = await main(gitdir);
    await writeFile(join(workspace, "a.txt"), "unsaved");

    fetchSpy.mockResolvedValue(fetched(genesis));
    await app.prepare(live(), false);
    expect({
      main: await main(gitdir),
      file: fs.readFileSync(join(workspace, "a.txt"), "utf8"),
    }).toEqual({ main: local, file: "unsaved" });

    const moved = await hubVersion(gitdir, genesis);
    fetchSpy.mockResolvedValue(moved);
    await app.prepare(live(), false);
    expect({
      main: await main(gitdir),
      files: fs.readdirSync(workspace),
      file: fs.readFileSync(join(workspace, "hub.txt"), "utf8"),
    }).toEqual({ main: moved.fetchHead, files: ["hub.txt"], file: "hub" });
  } finally {
    pushSpy.mockRestore();
    fetchSpy.mockRestore();
  }
});

test("a folder the workspace holds where the hub's main has a file does not stop the workspace becoming main", async () => {
  const { app, workspace, gitdir, genesis } = await attachedRepository({
    "a.txt": "local",
  });
  const pushSpy = spyOn(git, "push").mockRejectedValue(new Error("offline"));
  const fetchSpy = spyOn(git, "fetch");
  try {
    app.schedule("Start");
    await app.idle();
    await mkdir(join(workspace, "hub.txt"));
    await writeFile(join(workspace, "hub.txt", "inner.txt"), "unsaved");
    await mkdir(join(workspace, "node_modules", "left-pad"), {
      recursive: true,
    });
    const moved = await hubVersion(gitdir, genesis);
    fetchSpy.mockResolvedValue(moved);

    await app.prepare(live(), false);

    expect({
      main: await main(gitdir),
      files: fs.readdirSync(workspace).sort(),
      file: fs.readFileSync(join(workspace, "hub.txt"), "utf8"),
      installed: fs.readdirSync(join(workspace, "node_modules")),
    }).toEqual({
      main: moved.fetchHead,
      files: ["hub.txt", "node_modules"],
      file: "hub",
      installed: ["left-pad"],
    });
  } finally {
    pushSpy.mockRestore();
    fetchSpy.mockRestore();
  }
});

test("a workspace that could not be returned to a main that moved is never committed over it, and the next run returns it", async () => {
  const { app, open, workspace, gitdir, genesis } = await attachedRepository({
    "a.txt": "local",
  });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  const fetchSpy = spyOn(git, "fetch");
  const checkoutSpy = spyOn(git, "checkout");
  try {
    app.schedule("Start");
    await app.idle();
    const moved = await hubVersion(gitdir, genesis);
    fetchSpy.mockResolvedValue(moved);
    checkoutSpy.mockRejectedValueOnce(new Error("disk"));

    await app.prepare(live(), false);
    app.schedule("Start");
    await app.idle();
    expect({ main: await main(gitdir), status: app.status() }).toEqual({
      main: moved.fetchHead,
      status: {
        state: "failed",
        commit: expect.any(String),
        error: expect.stringMatching(/^app_workspace_unrestored:/),
      },
    });

    const next = open();
    await next.prepare(live(), false);
    next.schedule("Start");
    await next.idle();
    expect({
      main: await main(gitdir),
      files: fs.readdirSync(workspace),
      status: next.status(),
    }).toEqual({
      main: moved.fetchHead,
      files: ["hub.txt"],
      status: { state: "current" },
    });
  } finally {
    pushSpy.mockRestore();
    fetchSpy.mockRestore();
    checkoutSpy.mockRestore();
  }
});

test("main does not move to the hub's while the workspace cannot be marked as not yet returned to it", async () => {
  const { app, workspace, gitdir, genesis } = await attachedRepository({
    "a.txt": "local",
  });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  const fetchSpy = spyOn(git, "fetch");
  try {
    app.schedule("Start");
    await app.idle();
    const local = await main(gitdir);
    fetchSpy.mockResolvedValue(await hubVersion(gitdir, genesis));
    // A folder where the mark goes fails its write, as a full disk does.
    await mkdir(join(workspace, "..", "app.unrestored"));

    await app.prepare(live(), false);

    expect(await main(gitdir)).toBe(local);
  } finally {
    pushSpy.mockRestore();
    fetchSpy.mockRestore();
  }
});

test("a workspace returned to main keeps the installed packages and environment files in a folder main lacks", async () => {
  const { app, workspace, gitdir } = await attachedRepository({
    "a.txt": "saved",
  });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  const fetchSpy = spyOn(git, "fetch");
  try {
    app.schedule("Start");
    await app.idle();
    fetchSpy.mockResolvedValue(fetched(await main(gitdir)));
    const client = join(workspace, "client");
    await mkdir(join(client, "node_modules", "left-pad"), { recursive: true });
    await mkdir(join(client, "src"));
    await writeFile(join(client, "src", "unsaved.ts"), "");
    await writeFile(join(client, ".env.local"), "SECRET=1");
    await mkdir(join(workspace, "server", "src"), { recursive: true });
    await writeFile(join(workspace, "server", "src", "unsaved.ts"), "");

    await app.prepare(live(), true);

    expect({
      files: fs.readdirSync(workspace).sort(),
      client: fs.readdirSync(client).sort(),
      installed: fs.readdirSync(join(client, "node_modules")),
    }).toEqual({
      files: ["a.txt", "client"],
      client: [".env.local", "node_modules"],
      installed: ["left-pad"],
    });
  } finally {
    pushSpy.mockRestore();
    fetchSpy.mockRestore();
  }
});

test("a folder that holds environment files and installed packages where main has a file stays, and the workspace is not returned to main", async () => {
  const { app, workspace, gitdir, genesis } = await attachedRepository({
    "a.txt": "local",
  });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  const fetchSpy = spyOn(git, "fetch");
  try {
    app.schedule("Start");
    await app.idle();
    const client = join(workspace, "client");
    await mkdir(join(client, "node_modules", "left-pad"), { recursive: true });
    await writeFile(join(client, ".env.local"), "SECRET=1");
    fetchSpy.mockResolvedValue(await hubVersion(gitdir, genesis, "client"));

    await app.prepare(live(), false);

    expect({
      client: fs.readdirSync(client).sort(),
      secret: fs.readFileSync(join(client, ".env.local"), "utf8"),
      installed: fs.readdirSync(join(client, "node_modules")),
      marked: fs.existsSync(join(workspace, "..", "app.unrestored")),
      status: app.status(),
    }).toEqual({
      client: [".env.local", "node_modules"],
      secret: "SECRET=1",
      installed: ["left-pad"],
      marked: true,
      status: {
        state: "failed",
        commit: expect.any(String),
        error: expect.stringMatching(
          /^app_workspace_unrestored:.*app_workspace_protected:/,
        ),
      },
    });
  } finally {
    pushSpy.mockRestore();
    fetchSpy.mockRestore();
  }
});

test("a file an interrupted run named in .gitignore is removed with the rest of its work", async () => {
  const { app, workspace, gitdir } = await attachedRepository({
    "a.txt": "saved",
    ".gitignore": "node_modules\n",
  });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  const fetchSpy = spyOn(git, "fetch");
  try {
    app.schedule("Start");
    await app.idle();
    fetchSpy.mockResolvedValue(fetched(await main(gitdir)));
    await writeFile(join(workspace, ".gitignore"), "node_modules\nstray.ts\n");
    await writeFile(join(workspace, "stray.ts"), "unsaved");
    await mkdir(join(workspace, "node_modules", "left-pad"), {
      recursive: true,
    });

    await app.prepare(live(), true);

    expect({
      files: fs.readdirSync(workspace).sort(),
      ignore: fs.readFileSync(join(workspace, ".gitignore"), "utf8"),
      marked: fs.existsSync(join(workspace, "..", "app.unrestored")),
    }).toEqual({
      files: [".gitignore", "a.txt", "node_modules"],
      ignore: "node_modules\n",
      marked: false,
    });
  } finally {
    pushSpy.mockRestore();
    fetchSpy.mockRestore();
  }
});

test("a workspace whose files still differ from main after the checkout stays marked as not returned to it", async () => {
  const { app, workspace, gitdir } = await attachedRepository({
    "a.txt": "saved",
  });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  const fetchSpy = spyOn(git, "fetch");
  const checkoutSpy = spyOn(git, "checkout");
  try {
    app.schedule("Start");
    await app.idle();
    fetchSpy.mockResolvedValue(fetched(await main(gitdir)));
    await writeFile(join(workspace, "a.txt"), "unsaved");
    checkoutSpy.mockResolvedValueOnce(undefined);

    await app.prepare(live(), true);

    expect({
      marked: fs.existsSync(join(workspace, "..", "app.unrestored")),
      status: app.status(),
    }).toEqual({
      marked: true,
      status: {
        state: "failed",
        commit: expect.any(String),
        error: expect.stringMatching(
          /^app_workspace_unrestored:.*app_workspace_differs:/,
        ),
      },
    });
  } finally {
    pushSpy.mockRestore();
    fetchSpy.mockRestore();
    checkoutSpy.mockRestore();
  }
});

test("a main ref a stop cut short goes back to the last version the hub holds, and the workspace with it", async () => {
  const { app, open, workspace, gitdir } = await attachedRepository({
    "a.txt": "saved",
  });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  const fetchSpy = spyOn(git, "fetch");
  try {
    app.schedule("Start");
    await app.idle();
    const saved = await main(gitdir);
    fetchSpy.mockResolvedValue(fetched(saved));
    await writeFile(join(workspace, "a.txt"), "unsaved");
    await writeFile(join(gitdir, "refs", "heads", "main"), "");

    const next = open();
    const restored = await next.prepare(live(), false);
    next.schedule("Start");
    await next.idle();

    expect({
      restored,
      main: await main(gitdir),
      file: fs.readFileSync(join(workspace, "a.txt"), "utf8"),
      status: next.status(),
    }).toEqual({
      restored: true,
      main: saved,
      file: "saved",
      status: { state: "current" },
    });
  } finally {
    pushSpy.mockRestore();
    fetchSpy.mockRestore();
  }
});

test("an index a stop cut short is removed, the workspace goes back to main, and later versions are made", async () => {
  const { app, open, workspace, gitdir } = await attachedRepository({
    "a.txt": "saved",
  });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  const fetchSpy = spyOn(git, "fetch");
  try {
    app.schedule("Start");
    await app.idle();
    const saved = await main(gitdir);
    fetchSpy.mockResolvedValue(fetched(saved));
    await writeFile(join(workspace, "a.txt"), "half-written");
    await writeFile(join(gitdir, "index"), "DIRC");

    const next = open();
    const restored = await next.prepare(live(), false);
    const file = fs.readFileSync(join(workspace, "a.txt"), "utf8");
    await writeFile(join(workspace, "a.txt"), "edited");
    next.schedule(EDIT);
    await next.idle();

    expect({
      restored,
      file,
      index: await git.listFiles({ fs, gitdir }),
      status: next.status(),
      moved: (await main(gitdir)) !== saved,
    }).toEqual({
      restored: true,
      file: "saved",
      index: ["a.txt"],
      status: { state: "current", commit: await main(gitdir) },
      moved: true,
    });
  } finally {
    pushSpy.mockRestore();
    fetchSpy.mockRestore();
  }
});

test("files a run that was interrupted left in a workspace seeded without the hub's main stay marked while main cannot be cloned, and go back to main once it is", async () => {
  const root = await mkdtemp(join(tmpdir(), "sb-app-repository-seeded-"));
  roots.push(root);
  const workspace = join(root, "workspace");
  const gitdir = join(root, "app.git");
  await mkdir(workspace);
  await writeFile(join(workspace, "half.txt"), "half-written");
  await writeFile(join(root, "app.unattached"), "");
  const open = () =>
    createAppRepository({
      workspace,
      access: accessTo("http://127.0.0.1/git"),
      revoke: async () => undefined,
      sign: async () =>
        "-----BEGIN SSH SIGNATURE-----\n-----END SSH SIGNATURE-----",
    });
  const marks = () =>
    fs
      .readdirSync(root)
      .filter((name) => name.startsWith("app.un"))
      .sort();
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  const cloneSpy = spyOn(git, "clone").mockRejectedValue(new Error("offline"));
  try {
    const offline = await open().prepare(live(), true);
    const kept = { files: fs.readdirSync(workspace), marks: marks() };

    let hub = "";
    cloneSpy.mockImplementation(async (options) => {
      const staging = options.gitdir;
      if (staging === undefined) throw new Error("clone_without_gitdir");
      await git.init({
        fs,
        dir: workspace,
        gitdir: staging,
        defaultBranch: "main",
      });
      const identity = {
        name: "Hub",
        email: "hub@example.com",
        timestamp: 1_700_000_000,
        timezoneOffset: 0,
      };
      const genesis = await git.commit({
        fs,
        gitdir: staging,
        ref: "refs/heads/main",
        tree: await git.writeTree({ fs, gitdir: staging, tree: [] }),
        author: identity,
        committer: identity,
        message: "Genesis\n",
      });
      hub = (await hubVersion(staging, genesis)).fetchHead;
      await git.writeRef({
        fs,
        gitdir: staging,
        ref: "refs/heads/main",
        value: hub,
        force: true,
      });
    });
    const next = open();
    const restored = await next.prepare(live(), false);
    next.schedule("Start");
    await next.idle();

    expect({
      offline,
      kept,
      restored,
      files: fs.readdirSync(workspace),
      marks: marks(),
      main: await main(gitdir),
      status: next.status(),
    }).toEqual({
      offline: false,
      kept: {
        files: ["half.txt"],
        marks: ["app.unattached", "app.unrestored"],
      },
      restored: true,
      files: ["hub.txt"],
      marks: [],
      main: hub,
      status: { state: "current" },
    });
  } finally {
    pushSpy.mockRestore();
    cloneSpy.mockRestore();
  }
});

test("a version moves main by renaming a whole ref into place, and leaves nothing else beside it", async () => {
  const { app, workspace, gitdir } = await attachedRepository({
    "a.txt": "saved",
  });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  try {
    app.schedule("Start");
    await app.idle();
    const before = fs.statSync(join(gitdir, "refs", "heads", "main")).ino;
    await writeFile(join(workspace, "a.txt"), "edited");
    app.schedule(EDIT);
    await app.idle();

    expect({
      replaced:
        fs.statSync(join(gitdir, "refs", "heads", "main")).ino !== before,
      main: fs.readFileSync(join(gitdir, "refs", "heads", "main"), "utf8"),
      staging: fs
        .readdirSync(gitdir)
        .filter((name) => name.startsWith("main.")),
    }).toEqual({
      replaced: true,
      main: `${app.status().commit}\n`,
      staging: [],
    });
  } finally {
    pushSpy.mockRestore();
  }
});

test("a workspace holds unsaved work while its files are not main's or the hub lacks main", async () => {
  const { app, workspace } = await attachedRepository({ "a.txt": "saved" });
  const pushSpy = spyOn(git, "push").mockResolvedValue({
    ok: true,
    error: null,
    refs: {},
  });
  try {
    app.schedule("Start");
    await app.idle();
    const pushed = await app.unsaved();

    await writeFile(join(workspace, "a.txt"), "edited");
    const edited = await app.unsaved();

    pushSpy.mockRejectedValue(new Error("offline"));
    app.schedule("Edit");
    await app.idle();
    const unpushed = await app.unsaved();

    expect({ pushed, edited, unpushed }).toEqual({
      pushed: false,
      edited: true,
      unpushed: true,
    });
  } finally {
    pushSpy.mockRestore();
  }
});

test("a fetch the run stops waiting on ends its request to the hub", () =>
  stopEndsRequest(
    async (url) => (await attachedRepository({ "a.txt": "local" }, url)).app,
  ));

test("a clone the run stops waiting on ends its request to the hub", () =>
  stopEndsRequest((url) => repository(accessTo(url))));

test("closing waits for a fetch under way, so nothing writes the git directory once the workspace is released", async () => {
  const { app, gitdir } = await attachedRepository({ "a.txt": "local" });
  const head = fetched(await main(gitdir));
  await closeWaitsFor(app, (held) =>
    spyOn(git, "fetch").mockImplementation(async () => {
      await held();
      return head;
    }),
  );
});

test("closing waits for a clone under way, so nothing writes the workspace once it is released", async () => {
  await closeWaitsFor(
    await repository(accessTo("http://127.0.0.1/git")),
    (held) => spyOn(git, "clone").mockImplementation(held),
  );
});
