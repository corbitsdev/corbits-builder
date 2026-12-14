import type { TargetOptions } from "../target.ts";
import {
  assertCliOk,
  buildContainerTarget,
  CONTAINER_BIN,
  CONTAINER_CACHE,
  CONTAINER_WORKSPACE,
  containerBaseEnv,
  prepareContainerHost,
  resolveContainerHostUrl,
  SMOLVM_BRIDGE_HOST,
  stopCli,
  type ContainerMount,
  type ContainerTarget,
  type ContainerTargetConfig,
} from "./shared.ts";

function smolvmStartArgs(
  name: string,
  options: TargetOptions,
  mounts: readonly ContainerMount[],
  config: ContainerTargetConfig,
): string[] {
  const binary = config.runtime ?? "smolvm";
  const args = [
    binary,
    "machine",
    "start",
    name,
    "--volume",
    `${options.paths.workspace}:${CONTAINER_WORKSPACE}`,
    "--volume",
    `${options.paths.bin}:${CONTAINER_BIN}:ro`,
  ];
  if (options.cacheDir) args.push("--volume", `${options.cacheDir}:${CONTAINER_CACHE}`);
  for (const mount of mounts) {
    args.push("--volume", `${mount.host}:${mount.container}${mount.readOnly ? ":ro" : ""}`);
  }
  if (config.image) args.push("--image", config.image);
  if (config.extraArgs) args.push(...config.extraArgs);
  return args;
}

export async function createSmolvmTarget(
  options: TargetOptions,
  config: ContainerTargetConfig = {},
): Promise<ContainerTarget> {
  const mounts = await prepareContainerHost(options);
  const binary = config.runtime ?? "smolvm";
  const hostUrl = resolveContainerHostUrl(options, config, SMOLVM_BRIDGE_HOST);
  const name = `builder-${crypto.randomUUID().slice(0, 12)}`;
  const containerId = (await assertCliOk(smolvmStartArgs(name, options, mounts, config), "smolvm machine start")) || name;
  const baseEnv = containerBaseEnv(options, hostUrl);

  const spawnExec = (command: string, extraEnv?: Record<string, string>) => {
    const argv = [binary, "machine", "exec", name, "--workdir", CONTAINER_WORKSPACE];
    for (const [key, value] of Object.entries({ ...baseEnv, ...extraEnv })) {
      argv.push("--env", `${key}=${value}`);
    }
    argv.push("--", "/bin/sh", "-c", command);
    return Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: true });
  };

  return buildContainerTarget(options, {
    containerId,
    mounts,
    spawnExec,
    stopContainer: () => stopCli([binary, "machine", "stop", name], `${binary} machine stop ${name}`),
  });
}
