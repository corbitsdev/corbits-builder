import { type } from "arktype";
import type { Env, Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { GivenQuestionAnswer } from "@corbits-builder/schemas/conversation";
import { actorOf } from "../access/index.ts";
import { RequestError } from "../http/errors.ts";
import { body, security } from "../http/route-parts.ts";
import { renderProjectError } from "../http/refusal.ts";
import type { Answer } from "./answer.ts";

const AnswerPost = type({
  "+": "reject",
  gateRef: "string > 0",
  answer: GivenQuestionAnswer,
});

/** `POST /:projectId/answers`, mounted on the projects router. */
export function mountAnswerRoutes<E extends Env>(
  app: Hono<E>,
  answer: Answer,
): void {
  app.post(
    "/:projectId/answers",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "answerQuestion",
      description:
        "The signed-in person answers a question or a screen a run of the project is waiting on, by its gate ref: a question card's answers with any details the person added to one, a screen's output, or a reply they typed instead. For a screen's output the hub checks it against the screen's output schema, saves the project values the screen writes from it where they changed, records what it approves among the facts the question allows, and sets the project preferences it names. Then it gives the answer to the run as the person. A reply is given as it is.",
      security,
      requestBody: {
        required: true,
        content: { "application/json": { schema: resolver(AnswerPost) } },
      },
      responses: {
        200: { description: "The answer was recorded and delivered" },
        400: {
          description:
            "The output does not fit the screen; text says, for the person, each part that is wrong and that the question is still open",
        },
        403: { description: "The caller is not a person on the project" },
        404: { description: "No question by that gate ref" },
        409: {
          description:
            "The question was answered already, or the answer approves what was not asked or a version that is no longer the newest",
        },
      },
    }),
    async (c) => {
      try {
        const input = AnswerPost(await body(c));
        if (input instanceof type.errors)
          throw new RequestError(400, "invalid_answer", {
            issues: input.summary,
          });
        await answer(
          actorOf(c),
          c.req.param("projectId") ?? "",
          input.gateRef,
          input.answer,
        );
        return c.json({ gateRef: input.gateRef });
      } catch (error) {
        return renderProjectError(c, error);
      }
    },
  );
}
