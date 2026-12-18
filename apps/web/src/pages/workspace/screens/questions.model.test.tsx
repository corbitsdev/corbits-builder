import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import * as api from "../../../api/conversation.ts";
import { useQuestions } from "./questions.model.ts";

const PICKED = { output: { path: "quick", design: "quiet" } };

afterEach(() => {
  mock.restore();
});

describe("an answer with files attached in the box", () => {
  function answering(uploaded: string[] | undefined, accepts = true) {
    const steps: string[] = [];
    const sent = spyOn(api, "answerQuestion").mockImplementation(
      async (_projectId, questionId) => {
        steps.push("answer");
        if (!accepts) throw new Error("offline");
        return { questionId };
      },
    );
    let answer: ReturnType<typeof useQuestions>["answer"] | undefined;
    function Probe() {
      ({ answer } = useQuestions({
        projectId: "p",
        loaded: [],
        archived: false,
        reload: () => {},
        onChanged: () => {},
        setSending: () => {},
        uploadFiles: async () => {
          steps.push("upload");
          return uploaded;
        },
        clearFiles: () => steps.push("clear"),
      }));
      return null;
    }
    renderToStaticMarkup(<Probe />);
    if (answer === undefined) throw new Error("expected the hook to render");
    return { answer, steps, sent };
  }

  test("uploads first, names the files, and empties the box once it is accepted", async () => {
    const { answer, steps, sent } = answering(["a-1"]);
    expect(await answer("q", PICKED)).toBe(true);
    expect(steps).toEqual(["upload", "answer", "clear"]);
    expect(sent.mock.calls[0]?.[2]).toEqual({
      ...PICKED,
      attachments: ["a-1"],
    });
  });

  test("keeps the files when the upload or the answer fails, and when it is a cancel", async () => {
    const unsent = answering(undefined);
    expect(await unsent.answer("q", PICKED)).toBe(false);
    expect(unsent.steps).toEqual(["upload"]);

    const refused = answering(["a-1"], false);
    expect(await refused.answer("q", PICKED)).toBe(false);
    expect(refused.steps).toEqual(["upload", "answer"]);

    const cancelled = answering(["a-1"]);
    await cancelled.answer("q", { reply: "Never mind" }, { cancel: true });
    expect(cancelled.steps).toEqual(["answer"]);
  });
});
