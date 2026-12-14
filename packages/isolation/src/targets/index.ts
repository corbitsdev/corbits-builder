import { createTarget, type TargetFactory } from "../target.ts";
import { createAppleContainerTarget } from "./apple-container.ts";
import { createDockerTarget } from "./docker.ts";
import { createSmolvmTarget } from "./smolvm.ts";

export { createAppleContainerTarget } from "./apple-container.ts";
export { createDockerTarget } from "./docker.ts";
export { type ContainerMount, type ContainerTarget, type ContainerTargetConfig } from "./shared.ts";
export { createSmolvmTarget } from "./smolvm.ts";

export type IsolationMode = "auto" | "seatbelt" | "docker" | "apple-container" | "smolvm";

export function isContainerIsolation(mode: IsolationMode = "auto"): boolean {
  return mode === "docker" || mode === "apple-container" || mode === "smolvm";
}

export function resolveTargetFactory(mode: IsolationMode = "auto"): TargetFactory {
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
