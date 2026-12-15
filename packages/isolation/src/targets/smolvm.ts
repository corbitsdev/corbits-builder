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

const SMOLVM_BACKEND: ContainerCliBackend = {
  defaultRuntime: "smolvm",
  // SmolVM bridges a host Unix socket into the guest with --mount-socket HOST:GUEST
  // and blocks private/loopback/IMDS egress natively with --block-private.
  transport: "socket",
  async start({ binary, name, options, mounts, config }) {
    await assertCliOk(
      [
        binary,
        "machine",
        "create",
        "--name",
        name,
        "--image",
        config.image ?? DEFAULT_IMAGE,
        "--block-private",
        ...(options.commands.length > 0
          ? ["--mount-socket", `${options.paths.socket}:${CONTAINER_SOCKET}`]
          : []),
        ...containerVolumeArgs("--volume", options, mounts),
        ...(config.extraArgs ?? []),
        "--",
        "/bin/sh",
        "-c",
        "while true; do sleep 3600; done",
      ],
      "smolvm machine create",
    );
    try {
      await assertCliOk(
        [binary, "machine", "start", "--name", name],
        "smolvm machine start",
      );
    } catch (cause) {
      await stopCli(
        [binary, "machine", "delete", "--name", name, "--force"],
        `${binary} machine delete ${name}`,
      );
      throw cause;
    }
    return name;
  },
  // SmolVM accepts environment variables at exec time rather than machine start.
  execArgs: ({ binary, name, command, baseEnv, extraEnv }) => [
    binary,
    "machine",
    "exec",
    "--name",
    name,
    "--workdir",
    CONTAINER_WORKSPACE,
    ...containerEnvArgs("--env", { ...baseEnv, ...extraEnv }),
    "--",
    "/bin/sh",
    "-c",
    command,
  ],
  async stop(binary, name) {
    const stopped = await stopCli(
      [binary, "machine", "stop", "--name", name],
      `${binary} machine stop ${name}`,
    );
    const deleted = await stopCli(
      [binary, "machine", "delete", "--name", name, "--force"],
      `${binary} machine delete ${name}`,
    );
    return stopped && deleted;
  },
};

export function createSmolvmTarget(
  options: TargetOptions,
  config: ContainerTargetConfig = {},
): Promise<ContainerTarget> {
  return createContainerTarget(SMOLVM_BACKEND, options, config);
}
