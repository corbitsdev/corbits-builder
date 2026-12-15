import type { TargetOptions } from "../target.ts";
import {
  assertCliOk,
  CONTAINER_WORKSPACE,
  containerEnvArgs,
  containerVolumeArgs,
  createContainerTarget,
  DEFAULT_IMAGE,
  DOCKER_BRIDGE_HOST,
  stopCli,
  type ContainerCliBackend,
  type ContainerTarget,
  type ContainerTargetConfig,
} from "./shared.ts";

const DOCKER_BACKEND: ContainerCliBackend = {
  defaultRuntime: "docker",
  transport: "http",
  defaultBridgeHost: DOCKER_BRIDGE_HOST,
  start: ({ binary, name, options, baseEnv, mounts, config }) =>
    assertCliOk(
      [
        binary,
        "run",
        "-d",
        "--rm",
        "--init",
        "--name",
        name,
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--pids-limit=256",
        "--add-host=host.docker.internal:host-gateway",
        "-w",
        CONTAINER_WORKSPACE,
        ...containerVolumeArgs("-v", options, mounts),
        ...containerEnvArgs("-e", baseEnv),
        ...(config.extraArgs ?? []),
        config.image ?? DEFAULT_IMAGE,
        "sleep",
        "infinity",
      ],
      "docker run",
    ),
  execArgs: ({ binary, name, command, extraEnv }) => [
    binary,
    "exec",
    "-w",
    CONTAINER_WORKSPACE,
    ...containerEnvArgs("-e", extraEnv),
    name,
    "/bin/sh",
    "-c",
    command,
  ],
  stop: (binary, name) =>
    stopCli([binary, "stop", "-t", "5", name], `${binary} stop ${name}`),
};

export function createDockerTarget(
  options: TargetOptions,
  config: ContainerTargetConfig = {},
): Promise<ContainerTarget> {
  return createContainerTarget(DOCKER_BACKEND, options, config);
}
