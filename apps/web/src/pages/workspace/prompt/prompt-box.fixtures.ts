import { createRef } from "react";
import { fn } from "storybook/test";
import type { PromptQuestion } from "@corbits-builder/schemas/conversation";
import { wording } from "../../../config.ts";
import type { RoomComposer } from "./prompt-box.view.tsx";

export type ComposerDock = RoomComposer & {
  kind: "composer";
  draftKey: string;
};

export const composer: ComposerDock = {
  kind: "composer",
  draftKey: "unsent:story",
  text: "",
  onTextChange: fn(),
  onSend: fn(),
  placeholder: wording.composer.reply,
  inputRef: createRef(),
  working: false,
  busy: false,
  disabled: false,
  needsProvider: false,
  onEnableAi: fn(),
  attachments: {
    files: [],
    accept: "text/plain,image/png",
    fault: null,
    onAdd: fn(),
    onRemove: fn(),
  },
  sendFault: null,
  suggestedReplies: [],
  onReply: fn(),
  sendLabel: null,
  status: null,
  onStop: fn(),
};

export const working: ComposerDock = {
  ...composer,
  working: true,
  status: { state: "working", label: "Writing the Problem brief" },
};

export const question: PromptQuestion = {
  seq: 1,
  at: "2026-10-30T12:00:00.000Z",
  questionId: "prompt-box-question",
  status: "open",
  asked: {
    questions: [
      {
        id: "orders",
        header: "Orders",
        question: "What will people order?",
        options: [
          {
            label: "Cakes for collection (Recommended)",
            description: "Ordered a day or more ahead.",
          },
          {
            label: "Bread for delivery",
            description: "Delivered each morning.",
          },
        ],
        multiple: false,
        custom: true,
      },
      {
        id: "devices",
        header: "Devices",
        question: "Where will people order from?",
        options: [
          { label: "Phone", description: "" },
          { label: "Desktop browser", description: "" },
        ],
        multiple: true,
        custom: false,
      },
    ],
  },
};
