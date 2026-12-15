import type {
  PendingDocumentApproval,
  PromptQuestion,
  QuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import type { RoomComposer } from "./room-composer-parts.tsx";

export type BoxWaiting =
  | {
      kind: "question";
      question: PromptQuestion;
      disabled: boolean;
      onAnswer: (answer: QuestionAnswer) => Promise<boolean>;
    }
  | {
      kind: "screen";
      title: string;
      decides: boolean;
    }
  | {
      kind: "approval";
      approval: PendingDocumentApproval;
      approving: boolean;
      onApprove: () => void;
    };

export type RoomDock =
  | {
      kind: "archived";
      restoring: boolean;
      fault: string | null;
      onRestore: () => void;
    }
  | ({ kind: "composer" } & RoomComposer);
