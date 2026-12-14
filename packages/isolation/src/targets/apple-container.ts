import type { TargetOptions } from "../target.ts";
import {
  APPLE_CONTAINER_BRIDGE_HOST,
  assertCliOk,
  buildContainerTarget,
  CONTAINER_BIN,
  CONTAINER_CACHE,
  CONTAINER_WORKSPACE,
  containerBaseEnv,
  DEFAULT_IMAGE,
  prepareContainerHost,
  resolveContainerHostUrl,
  stopCli,
  type ContainerMount,
  type ContainerTarget,
  type ContainerTargetConfig,
} from "./shared.ts";

function appleContainerRunArgs(
  name: string,
  options: TargetOptions,
  hostUrl: string,
  mounts: readonly ContainerMount[],
  config: ContainerTargetConfig,
): string[] {
  const binary = config.runtime ?? "container";
  const image = config.image ?? DEFAULT_IMAGE;
  const args = [
    binary,
    "run",
    "-d",
    "--rm",
    "--name",
    name,
    "-w",
    CONTAINER_WORKSPACE,
    "-v",
    `${options.paths.workspace}:${CONTAINER_WORKSPACE}`,
    "-v",
    `${options.paths.bin}:${CONTAINER_BIN}:ro`,
  ];
  if (options.cacheDir) args.push("-v", `${options.cacheDir}:${CONTAINER_CACHE}`);
  for (const mount of mounts) {
    args.push("-v", `${mount.host}:${mount.container}${mount.readOnly ? ":ro" : ""}`);
  }
  for (const [key, value] of Object.entries(containerBaseEnv(options, hostUrl))) {
    args.push("-e", `${key}=${value}`);
  }
  if (config.extraArgs) args.push(...config.extraArgs);
  args.push(image, "sleep", "infinity");
  return args;
}

export async function createAppleContainerTarget(
  options: TargetOptions,
  config: ContainerTargetConfig = {},
): Promise<ContainerTarget> {
  const mounts = await prepareContainerHost(options);
  const binary = config.runtime ?? "container";
  const hostUrl = resolveContainerHostUrl(options, config, APPLE_CONTAINER_BRIDGE_HOST);
  const name = `builder-${crypto.randomUUID().slice(0, 12)}`;
  const containerId = (await assertCliOk(appleContainerRunArgs(name, options, hostUrl, mounts, config), "container run")) || name;

  const spawnExec = (command: string, extraEnv?: Record<string, string>) => {
    const argv = [binary, "exec", "-w", CONTAINER_WORKSPACE];
    if (extraEnv) {
      for (const [key, value] of Object.entries(extraEnv)) argv.push("-e", `${key}=${value}`);
    }
    argv.push(name, "/bin/sh", "-c", command);
    return Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: true });
  };

  return buildContainerTarget(options, {
    containerId,
    mounts,
    spawnExec,
    stopContainer: () => stopCli([binary, "stop", name], `${binary} stop ${name}`),
  });
}
