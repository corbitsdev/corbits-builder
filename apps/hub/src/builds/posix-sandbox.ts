import {
  clearCommandProgress as clearProgress,
  createPosixBuildExecutor as createExecutor,
  noteCommandProgress as noteProgress,
  type ErrorFields,
} from "@corbits-builder/sandbox";
import { errorCode, requestErrorMetadata } from "../request-error.ts";
import { BROWSER_ARGS } from "./browser.ts";

export * from "@corbits-builder/sandbox";

const ERROR_FIELDS: ErrorFields = {
  code: errorCode,
  metadata: requestErrorMetadata,
};

export const noteCommandProgress = (workspace: string, line: string) =>
  noteProgress(workspace, line, ERROR_FIELDS);

export const clearCommandProgress = (workspace: string) =>
  clearProgress(workspace, ERROR_FIELDS);

export function createPosixBuildExecutor(
  ...args: Parameters<typeof createExecutor>
) {
  const [workspace, limits, layout, options] = args;
  return createExecutor(workspace, limits, layout, {
    browserArgs: BROWSER_ARGS,
    errorFields: ERROR_FIELDS,
    ...options,
  });
}
