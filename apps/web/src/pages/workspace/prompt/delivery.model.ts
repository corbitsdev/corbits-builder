import {
  showsScreen,
  type ConversationQuestion,
  type GivenQuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import { filesGoToChat } from "./box-submit.ts";
import type { useComposer } from "./composer.model.ts";

export function useDelivery({
  composer,
  question,
}: {
  composer: Pick<
    ReturnType<typeof useComposer>,
    "readText" | "setText" | "sending" | "mail" | "sendFiles" | "box"
  >;
  question: {
    openQuestion: ConversationQuestion | undefined;
    answer: (
      questionId: string,
      answer: GivenQuestionAnswer,
    ) => Promise<boolean>;
  };
}) {
  const { sending } = composer;
  const { openQuestion, answer } = question;
  const deliver = async (body: string, clearComposer = false) => {
    if (body.trim().length === 0 || sending) return false;
    // While the coordinator waits on its question, whatever the person types is their answer.
    if (openQuestion !== undefined) {
      const sent = await answer(openQuestion.questionId, {
        reply: body.trim(),
      });
      if (sent && clearComposer) composer.setText("");
      return sent;
    }
    return composer.mail(body, clearComposer);
  };
  const send = () => {
    const text = composer.readText();
    // Only words typed for a question card are its reply. A screen that turned the files down, such
    // as a secret or publish confirmation, stays open while they go to chat.
    if (
      filesGoToChat(
        composer.box.attachments.files.length > 0,
        text,
        openQuestion !== undefined && !showsScreen(openQuestion),
      )
    ) {
      void composer.sendFiles();
      return;
    }
    void deliver(text, true);
  };

  return {
    /** Sends the words where they go now; resolves whether they went. */
    deliver,
    /** Sends what the box holds. */
    send,
  };
}
