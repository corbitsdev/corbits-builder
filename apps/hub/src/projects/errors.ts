import type { Logger } from "@corbits-builder/log";
import { ProjectId } from "@corbits-builder/schemas/project";
import { RequestError } from "../http/errors.ts";

/**
 * Answers with `answer`, logging the code of a RequestError it throws before passing it on. A
 * refused run gets the reason in its answer and nothing else at the default log level shows it, so
 * the log records the code and `asked`, whose run asked, never what it sent.
 */
export async function logRefusals<T>(
  log: Logger,
  message: string,
  asked: Record<string, string>,
  answer: () => Promise<T>,
): Promise<T> {
  try {
    return await answer();
  } catch (error) {
    if (error instanceof RequestError)
      log.info(message, { code: error.code, ...asked });
    throw error;
  }
}

/** The grant resource that names a project. */
export const projectResource = (id: string) =>
  `project:${ProjectId.assert(id)}`;
