import {
  ConversationReceipt,
  type ConversationEvents,
  type GivenQuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import type { ProjectView } from "@corbits-builder/schemas/project";
import { wording } from "../config.ts";
import { apiRequest, projectPath, tenantPath } from "./transport.ts";
import {
  ApiFailure,
  type ChatMessage,
  type ConversationEvent,
  type Wait,
} from "./types.ts";
import { workspaceTenantId } from "./auth.ts";

export type { ConversationEvent };

export type ConversationTurn = {
  role: "person" | "assistant";
  text: string;
  at: number;
};

/**
 * The committed conversation. `runId` is null while no coordinator is bound; the turns still
 * carry what the project's earlier coordinators said.
 */
export async function readConversationEvents(
  projectId: string,
  signal?: AbortSignal,
): Promise<ConversationEvents> {
  const tenantId = await workspaceTenantId();
  return apiRequest(
    `${projectPath(tenantId, projectId)}/conversation/events`,
    signal,
  );
}

export type SendReceipt = { runId: string; address: string; messageId: string };

async function coordinatorRun(projectId: string) {
  const tenantId = await workspaceTenantId();
  const project = await apiRequest<ProjectView>(
    projectPath(tenantId, projectId),
  );
  if (project.coordinatorRunId === null)
    throw new ApiFailure(
      {
        code: "coordinator_unavailable",
        message: wording.conversation.noCoordinator,
        correlationId: "-",
        retryable: false,
      },
      409,
    );
  return { tenantId: project.tenantId, runId: project.coordinatorRunId };
}

/**
 * Sends one person message as native mail to the project's coordinator run
 * and composes the 202 receipt into the `ChatMessage` the thread renders:
 * the server minted the message id (the correlation id a later agent reply
 * names), the body is the person's own words, and `at` is this client's send
 * time — the receipt carries no per-message timestamp.
 */
export async function sendMessage(
  projectId: string,
  content: string,
): Promise<{
  receipt: SendReceipt;
  message: ChatMessage;
}> {
  const { tenantId, runId } = await coordinatorRun(projectId);
  const receipt = ConversationReceipt.assert(
    await apiRequest(
      `${tenantPath(tenantId)}/workflows/runs/${encodeURIComponent(runId)}/mail`,
      undefined,
      { content },
    ),
  );
  return {
    receipt,
    message: {
      id: receipt.messageId,
      author: "me",
      body: content,
      at: new Date().toISOString(),
      triggerMessageId: receipt.messageId,
    },
  };
}

export function isInputPark(event: ConversationEvent): boolean {
  return event.type === "SignalAwaited" && event.body["parkKind"] === "input";
}

export async function openDecisions(projectId: string): Promise<Wait[]> {
  const conversation = await readConversationEvents(projectId);
  if (conversation.runId === null) return [];
  // Only the latest input park is the person's move; earlier parks that a
  // later SignalReceived released are not waiting on anything.
  const park = [...conversation.events].reverse().find(isInputPark);
  const released =
    park !== undefined &&
    conversation.events.some(
      (event) => event.seq > park.seq && event.type === "SignalReceived",
    );
  if (park === undefined || released) return [];
  return [{ runId: conversation.runId, park: { seq: park.seq } }];
}

/**
 * When the person answered a question, as the log orders it: its answer carries a place in the log
 * but no time, so it is the latest time the log gave anything before it. Undefined while the log
 * has no answer to it.
 */
export function answeredAt(
  events: readonly ConversationEvent[],
  signalName: string,
): number | undefined {
  const answer = events.find(
    (event) =>
      event.type === "SignalReceived" &&
      event.body["signalName"] === signalName,
  );
  if (answer === undefined) return undefined;
  let latest: number | undefined;
  for (const event of events) {
    const at = event.body["at"];
    if (event.seq >= answer.seq || typeof at !== "string") continue;
    latest = Math.max(latest ?? 0, Date.parse(at));
  }
  return latest;
}

/**
 * Answers the coordinator's open question through the server, which saves and records what a screen's
 * answer does; the run takes it as the question call's result.
 */
export async function answerQuestion(
  projectId: string,
  signalName: string,
  answer: GivenQuestionAnswer,
): Promise<void> {
  const tenantId = await workspaceTenantId();
  await apiRequest(`${projectPath(tenantId, projectId)}/answers`, undefined, {
    signalName,
    answer,
  });
}
