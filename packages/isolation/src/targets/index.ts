import { createTarget, type TargetFactory } from "../target.ts";
import { createAppleContainerTarget } from "./apple-container.ts";
import { createDockerTarget } from "./docker.ts";
import { createSmolvmTarget } from "./smolvm.ts";

export { createAppleContainerTarget } from "./apple-container.ts";
export { createDockerTarget } from "./docker.ts";
export {
  type ContainerMount,
  type ContainerTarget,
  type ContainerTargetConfig,
} from "./shared.ts";
export { createSmolvmTarget } from "./smolvm.ts";

export type IsolationMode =
  | "auto"
  | "seatbelt"
  | "docker"
  | "apple-container"
  | "smolvm";

export function isContainerIsolation(mode: IsolationMode = "auto"): boolean {
  return mode === "docker" || mode === "apple-container" || mode === "smolvm";
}

/**
 * True when the isolation target requires the host HTTP bridge instead of a mounted Unix socket:
 * Docker (VirtioFS does not bridge Unix sockets) and Linux bwrap (keeps AF_UNIX seccomp closed).
 */
export function usesHttpBridge(mode: IsolationMode = "auto"): boolean {
  if (mode === "docker") return true;
  return (
    (process.platform === "linux" || process.platform === "win32") &&
    (mode === "seatbelt" || mode === "auto")
  );
}

export function resolveTargetFactory(
  mode: IsolationMode = "auto",
): TargetFactory {
  switch (mode) {
    case "docker":
      return createDockerTarget;
    case "apple-container":
      return createAppleContainerTarget;
    case "smolvm":
      return createSmolvmTarget;
    case "seatbelt":
    case "auto":
      return createTarget;
  }
}
