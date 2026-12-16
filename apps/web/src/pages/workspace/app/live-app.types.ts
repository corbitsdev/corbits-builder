import type { PaneBarGroup } from "../pane-bar.tsx";

/** How the project's app stands, which decides what the pane draws. */
export type AppState =
  | { state: "loading" }
  | { state: "running"; url: string; revision?: number | undefined }
  | { state: "unavailable" }
  | { state: "refused"; reason: string }
  | { state: "error"; reason: string }
  | {
      state: "failed";
      error: string | undefined;
      log: readonly string[] | undefined;
    }
  | { state: "not_built" }
  | { state: "stopped" }
  | {
      state: "starting";
      phase: "installing" | "starting";
      version: string | undefined;
      log: readonly string[] | undefined;
    };

export type LiveAppViewProps = {
  app: AppState;
  demoLogin: { email: string; password: string } | undefined;
  checklist: string | null;
  files: PaneBarGroup;
  onRetry?: (() => void) | undefined;
};
