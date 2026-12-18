import type {
  ConversationQuestion,
  GivenQuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import type { useComposer } from "./composer.model.ts";

export function useDelivery({
  composer,
  question,
}: {
  composer: Pick<
    ReturnType<typeof useComposer>,
    "text" | "setText" | "sending" | "mail" | "sendFiles" | "box"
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
    if (composer.box.attachments.files.length > 0) {
      if (!sending) void composer.sendFiles();
      return;
    }
    void deliver(composer.text, true);
  };

  return {
    /** Sends the words where they go now; resolves whether they went. */
    deliver,
    /** Sends what the box holds. */
    send,
  };
}
