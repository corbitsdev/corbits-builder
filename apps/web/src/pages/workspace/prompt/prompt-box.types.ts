import type {
  PendingDocumentApproval,
  PromptQuestion,
  QuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import type {
  ProjectRemoval,
  StartedRemovalStatus,
} from "@corbits-builder/schemas/project";
import type { RoomComposer } from "./room-composer-parts.tsx";

export type BoxWaiting =
  | {
      kind: "question";
      question: PromptQuestion;
      disabled: boolean;
      onAnswer: (answer: QuestionAnswer) => Promise<boolean>;
      setAside?: boolean | undefined;
      onSetAside?: (() => void) | undefined;
      onRestore?: (() => void) | undefined;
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
      onOpen?: (() => void) | undefined;
    };

/** Where the project's started removal stands, as the foot of its room says it. */
export type RemovalBar = {
  status: StartedRemovalStatus;
  /** The approved steps, which the plan lists, and how much still blocks the removal. */
  approved: ProjectRemoval["approved"];
  left: number;
  /** Null for a person who cannot change the project; they see only where it stands. */
  actions: {
    /** Deletes a project that is ready, and shows what is left of any other. */
    onDelete: () => void;
    onCancel: () => void;
    busy: boolean;
  } | null;
};

/** The composer as the room gives it: where the draft is kept, not its text. */
export type DraftComposer = Omit<ComposerDock, "text"> & { draftKey: string };

export type DraftDock = StandInDock | DraftComposer;

export type RoomDock = StandInDock | ComposerDock;

type ComposerDock = {
  kind: "composer";
  removal?: RemovalBar | null;
} & RoomComposer;

/** What stands at the foot of the room in place of the composer. */
type StandInDock =
  | {
      kind: "archived";
      restoring: boolean;
      fault: string | null;
      onRestore: () => void;
    }
  | {
      /** A folder project whose folder the server cannot find: read-only until it is back. */
      kind: "folder_missing";
      path: string;
      retrying: boolean;
      onRetry: () => void;
    }
  | {
      /** A project with nothing left to do before it is deleted. */
      kind: "removal_ready";
      removal: RemovalBar;
    };
