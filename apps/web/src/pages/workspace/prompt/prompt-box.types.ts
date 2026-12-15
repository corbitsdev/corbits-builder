import type {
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
    };

export type RoomDock =
  | {
      kind: "archived";
      restoring: boolean;
      fault: string | null;
      onRestore: () => void;
    }
  | {
      kind: "modelNeeded";
      message: string;
      onOpenSettings: () => void;
      onRetry: () => void;
    }
  | { kind: "starting" }
  | {
      kind: "startFailed";
      message: string;
      onRetry: () => void;
    }
  | ({ kind: "composer" } & RoomComposer);
