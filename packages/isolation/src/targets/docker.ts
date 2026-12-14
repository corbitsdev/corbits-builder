import type { TargetOptions } from "../target.ts";
import {
  assertCliOk,
  buildContainerTarget,
  CONTAINER_BIN,
  CONTAINER_CACHE,
  CONTAINER_WORKSPACE,
  containerBaseEnv,
  DEFAULT_IMAGE,
  DOCKER_BRIDGE_HOST,
  prepareContainerHost,
  resolveContainerHostUrl,
  stopCli,
  type ContainerMount,
  type ContainerTarget,
  type ContainerTargetConfig,
} from "./shared.ts";

function dockerRunArgs(
  name: string,
  options: TargetOptions,
  hostUrl: string,
  mounts: readonly ContainerMount[],
  config: ContainerTargetConfig,
): string[] {
  const binary = config.runtime ?? "docker";
  const image = config.image ?? DEFAULT_IMAGE;
  const args = [
    binary,
    "run",
    "-d",
    "--rm",
    "--name",
    name,
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--add-host=host.docker.internal:host-gateway",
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

export async function createDockerTarget(
  options: TargetOptions,
  config: ContainerTargetConfig = {},
): Promise<ContainerTarget> {
  const mounts = await prepareContainerHost(options);
  const binary = config.runtime ?? "docker";
  const hostUrl = resolveContainerHostUrl(options, config, DOCKER_BRIDGE_HOST);
  const name = `builder-${crypto.randomUUID().slice(0, 12)}`;
  const containerId = (await assertCliOk(dockerRunArgs(name, options, hostUrl, mounts, config), "docker run")) || name;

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
    stopContainer: () => stopCli([binary, "stop", "-t", "5", name], `${binary} stop ${name}`),
  });
}
