import { getLogger } from "@intx/log";
import {
  WORKFLOW_RUN_REF,
  workflowRunRepoIdForAddress,
  type WorkflowRunReader,
} from "@intx/hub-sessions";
import {
  coordinatorQuestions,
  showsScreen,
  type ConversationQuestion,
} from "@corbits-builder/schemas/conversation";

import { SCREENS } from "../plugins/catalog.ts";
import { requestErrorMetadata } from "../request-error.ts";

const log = getLogger(["corbits-builder", "hub", "earlier-questions"]);

/** Whether a screen question names an action still installed in the active catalog. */
export function isInstalledScreen(asked: {
  plugin: string;
  action: string;
}): boolean {
  return SCREENS.some(
    ({ plugin, action }) => plugin === asked.plugin && action === asked.action,
  );
}

/**
 * The questions of a project's earlier coordinator runs, in run order, none open. An earlier run that
 * cannot be read costs only its own questions, so the person is never blocked by it.
 */
export async function earlierRunQuestions(
  runReader: WorkflowRunReader,
  runs: readonly { runId: string; address: string }[],
): Promise<ConversationQuestion[]> {
  const perRun = await Promise.all(
    runs.map(async ({ runId, address }) => {
      try {
        return coordinatorQuestions(
          await runReader.readRunEvents(
            workflowRunRepoIdForAddress(address),
            WORKFLOW_RUN_REF,
            runId,
          ),
          false,
        );
      } catch (error) {
        const { errorType, errorLocations } = requestErrorMetadata(error);
        log.error("Earlier coordinator run unreadable", {
          runId,
          errorType,
          errorLocations,
        });
        return [];
      }
    }),
  );
  // Omit unanswered retired screens from earlier runs so neither the UI nor resume context
  // instructs the new coordinator to re-open a screen action that no longer exists.
  return perRun
    .flat()
    .filter(
      (question) =>
        question.status === "answered" ||
        !showsScreen(question) ||
        isInstalledScreen(question.asked),
    );
}
