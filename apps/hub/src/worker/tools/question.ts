// The question tool: the person's answer is the call's result, so the call rests on an answer gate
// until the answers route answers it as the person.
import {
  QUESTION_TOOL_NAME,
  QuestionArguments,
} from "@corbits-builder/schemas/conversation";
import { GateRequest } from "@corbits-builder/schemas/gate";
import { defineTool, type PluginTool } from "@corbits-builder/plugin/tools";
import { QUESTION_DESCRIPTION, QUESTION_FIELDS } from "../../config/tools.ts";
import { described } from "./schema.ts";

export const questionTool = (): PluginTool =>
  defineTool({
    name: QUESTION_TOOL_NAME,
    description: QUESTION_DESCRIPTION,
    input: described(QuestionArguments, QUESTION_FIELDS),
    // Each prompt gets the id the person's answer names it by: its place in the call.
    run: ({ questions }) => ({
      pending: GateRequest.assert({
        kind: "question",
        questions: questions.map((question, index) => ({
          ...question,
          id: `q${String(index + 1)}`,
        })),
      }),
    }),
  }) as PluginTool;
