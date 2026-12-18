// The hub side of the seam: the Corbits Core node in process and RunControl. Everything exported
// here is a Builder type, so hub feature code never learns Core's vocabulary.

export type {
  RunId,
  RunLabels,
  RunStatus,
  EndedStatus,
  Waiting,
  Actor,
  TurnBlock,
  ConversationEntry,
  RunFailure,
  RunRecord,
  RunPage,
  RunEvent,
  RunEventPage,
  OpenGate,
  GateOpening,
  GateRef,
  GateAnswer,
  Attachment,
  SentMessage,
  StartRun,
  RunControl,
  WorkerEndpoint,
  Node,
} from "./types.ts";
export { GateClosed, RunNotFound } from "./errors.ts";
export { createNode, type NodeOptions } from "./node.ts";
export { runEnded } from "./status.ts";
