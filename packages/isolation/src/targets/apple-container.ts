import type { TargetOptions } from "../target.ts";
import {
  assertCliOk,
  CONTAINER_SOCKET,
  CONTAINER_WORKSPACE,
  containerEnvArgs,
  containerVolumeArgs,
  createContainerTarget,
  DEFAULT_IMAGE,
  stopCli,
  type ContainerCliBackend,
  type ContainerTarget,
  type ContainerTargetConfig,
} from "./shared.ts";

const APPLE_CONTAINER_BACKEND: ContainerCliBackend = {
  defaultRuntime: "container",
  // Apple container bridges a host Unix socket into the guest via -v host.sock:/run/builder/host.sock
  // over Virtualization.framework, avoiding 0.0.0.0 HTTP listeners and sudo DNS changes.
  transport: "socket",
  start: ({ binary, name, options, baseEnv, mounts, config }) =>
    assertCliOk(
      [
        binary,
        "run",
        "-d",
        "--rm",
        "--init",
        "--cap-drop",
        "ALL",
        "--name",
        name,
        "-w",
        CONTAINER_WORKSPACE,
        ...(options.commands.length > 0
          ? ["-v", `${options.paths.socket}:${CONTAINER_SOCKET}`]
          : []),
        ...containerVolumeArgs("-v", options, mounts),
        ...containerEnvArgs("-e", baseEnv),
        ...(config.extraArgs ?? []),
        config.image ?? DEFAULT_IMAGE,
        "sleep",
        "infinity",
      ],
      "container run",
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
    stopCli([binary, "stop", name], `${binary} stop ${name}`),
};

export function createAppleContainerTarget(
  options: TargetOptions,
  config: ContainerTargetConfig = {},
): Promise<ContainerTarget> {
  return createContainerTarget(APPLE_CONTAINER_BACKEND, options, config);
}
