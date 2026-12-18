import {
  AnswerQuestionReceipt,
  ProjectConversation,
  SendMessageReceipt,
  type GivenQuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import { workspaceTenantId } from "./auth.ts";
import { apiRequest, projectPath } from "./transport.ts";

/** Reads the Core-native conversation state for a project. */
export async function readProjectConversation(
  projectId: string,
  signal?: AbortSignal,
): Promise<ProjectConversation> {
  const tenantId = await workspaceTenantId();
  return ProjectConversation.assert(
    await apiRequest(
      `${projectPath(tenantId, projectId)}/conversation`,
      signal,
    ),
  );
}

/** Sends one message from the person to the project session. */
export async function sendMessage(
  projectId: string,
  content: string,
): Promise<SendMessageReceipt> {
  const tenantId = await workspaceTenantId();
  return SendMessageReceipt.assert(
    await apiRequest(
      `${projectPath(tenantId, projectId)}/messages`,
      undefined,
      { content },
    ),
  );
}

/** Answers an open question through the server. */
export async function answerQuestion(
  projectId: string,
  questionId: string,
  answer: GivenQuestionAnswer,
): Promise<AnswerQuestionReceipt> {
  const tenantId = await workspaceTenantId();
  return AnswerQuestionReceipt.assert(
    await apiRequest(`${projectPath(tenantId, projectId)}/answers`, undefined, {
      questionId,
      answer,
    }),
  );
}
