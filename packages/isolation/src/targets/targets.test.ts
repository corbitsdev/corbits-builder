import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAppleContainerTarget } from "./apple-container.ts";
import { createDockerTarget } from "./docker.ts";
import { CONTAINER_SOCKET, CONTAINER_WORKSPACE } from "./shared.ts";
import { createSmolvmTarget } from "./smolvm.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

async function setupFakeCli(failOnSubcommand?: string) {
  const root = await mkdtemp(join(tmpdir(), "isolation-targets-test-"));
  tempDirs.push(root);
  const logFile = join(root, "invocations.jsonl");
  const cli = join(root, "fake-cli");
  await writeFile(
    cli,
    `#!/usr/bin/env bun
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(args) + "\\n");
if (${JSON.stringify(failOnSubcommand ?? "")} && args.join(" ").includes(${JSON.stringify(failOnSubcommand ?? "")})) {
  process.stderr.write("simulated start failure\\n");
  process.exit(1);
}
process.stdout.write("fake-id\\n");
`,
  );
  await chmod(cli, 0o755);
  // Windows cannot run a shebang script, so a .cmd starts it with Bun.
  const runtime = process.platform === "win32" ? `${cli}.cmd` : cli;
  if (process.platform === "win32")
    await writeFile(
      runtime,
      `@echo off\r\n"${process.execPath}" "${cli}" %*\r\n`,
    );
  const paths = {
    workspace: join(root, "workspace"),
    home: join(root, "home"),
    bin: join(root, "bin"),
    state: join(root, "state"),
    socket: join(root, "sock", "builder.sock"),
  };
  const readLog = async (): Promise<string[][]> => {
    const raw = await readFile(logFile, "utf8");
    return raw
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as string[]);
  };
  return { cli: runtime, paths, readLog };
}

describe("container isolation targets", () => {
  test("Apple Container mounts the host Unix socket and drops all capabilities", async () => {
    const { cli, paths, readLog } = await setupFakeCli();
    const target = await createAppleContainerTarget(
      { paths, commands: ["builder"], token: "tok-apple" },
      { runtime: cli, image: "oven/bun:1-alpine" },
    );
    await target.exec("echo ok");
    await target.close();

    const calls = await readLog();
    expect(calls).toHaveLength(3);
    const [runArgs, execArgs, stopArgs] = calls;
    expect(runArgs).toBeDefined();
    expect(runArgs?.slice(0, 7)).toEqual([
      "run",
      "-d",
      "--rm",
      "--init",
      "--cap-drop",
      "ALL",
      "--name",
    ]);
    expect(runArgs).toContain(`${paths.socket}:${CONTAINER_SOCKET}`);
    expect(runArgs).toContain(`BUILDER_SOCKET=${CONTAINER_SOCKET}`);
    expect(runArgs).toContain("BUILDER_TOKEN=tok-apple");
    expect(runArgs?.some((arg) => arg.startsWith("BUILDER_HOST_URL="))).toBe(
      false,
    );
    expect(execArgs?.slice(0, 3)).toEqual(["exec", "-w", CONTAINER_WORKSPACE]);
    expect(stopArgs?.[0]).toBe("stop");
  });

  test("SmolVM creates with --block-private and --mount-socket, starts, execs, and deletes on close", async () => {
    const { cli, paths, readLog } = await setupFakeCli();
    const target = await createSmolvmTarget(
      { paths, commands: ["builder"], token: "tok-smol" },
      { runtime: cli, image: "oven/bun:1-alpine" },
    );
    await target.exec("echo ok");
    await target.close();

    const calls = await readLog();
    expect(calls).toHaveLength(5);
    const [createArgs, startArgs, execArgs, stopArgs, deleteArgs] = calls;
    expect(createArgs?.slice(0, 3)).toEqual(["machine", "create", "--name"]);
    expect(createArgs).toContain("--image");
    expect(createArgs).toContain("oven/bun:1-alpine");
    expect(createArgs).toContain("--block-private");
    expect(createArgs).toContain("--mount-socket");
    expect(createArgs).toContain(`${paths.socket}:${CONTAINER_SOCKET}`);
    expect(startArgs?.slice(0, 3)).toEqual(["machine", "start", "--name"]);
    expect(execArgs?.slice(0, 3)).toEqual(["machine", "exec", "--name"]);
    expect(execArgs).toContain(`BUILDER_SOCKET=${CONTAINER_SOCKET}`);
    expect(execArgs).toContain("BUILDER_TOKEN=tok-smol");
    expect(stopArgs?.slice(0, 3)).toEqual(["machine", "stop", "--name"]);
    expect(deleteArgs?.slice(0, 3)).toEqual(["machine", "delete", "--name"]);
    expect(deleteArgs).toContain("--force");
  });

  test("SmolVM deletes the created machine if machine start fails", async () => {
    const { cli, paths, readLog } = await setupFakeCli("machine start");
    let caught: unknown;
    try {
      await createSmolvmTarget(
        { paths, commands: ["builder"], token: "tok-smol" },
        { runtime: cli },
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    const calls = await readLog();
    expect(calls.map((args) => args.slice(0, 2))).toEqual([
      ["machine", "create"],
      ["machine", "start"],
      ["machine", "delete"],
    ]);
  });

  test("Docker uses hardened flags and the host.docker.internal HTTP bridge", async () => {
    const { cli, paths, readLog } = await setupFakeCli();
    const target = await createDockerTarget(
      {
        paths,
        commands: ["builder"],
        token: "tok-docker",
        hostPort: 9999,
        hostToken: "tok-docker",
      },
      { runtime: cli },
    );
    await target.exec("echo ok");
    await target.close();

    const calls = await readLog();
    expect(calls).toHaveLength(3);
    const [runArgs, execArgs, stopArgs] = calls;
    expect(runArgs).toContain("--init");
    expect(runArgs).toContain("--cap-drop=ALL");
    expect(runArgs).toContain("--security-opt=no-new-privileges");
    expect(runArgs).toContain("--pids-limit=256");
    expect(runArgs).toContain("--add-host=host.docker.internal:host-gateway");
    expect(runArgs).toContain(
      "BUILDER_HOST_URL=http://host.docker.internal:9999",
    );
    expect(runArgs).toContain("BUILDER_HOST_TOKEN=tok-docker");
    expect(execArgs?.slice(0, 3)).toEqual(["exec", "-w", CONTAINER_WORKSPACE]);
    expect(stopArgs?.slice(0, 3)).toEqual(["stop", "-t", "5"]);
  });
});
