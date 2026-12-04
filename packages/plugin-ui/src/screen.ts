import type {
  ApprovalRound,
  ApprovalRoundList,
  RecordReviewerDecision,
  StartApprovalRound,
  TriageDecisionInput,
} from "@corbits-builder/schemas/approval-round";

/** The view boundary contains data and named screen actions, never room controls. */
export type ScreenViewProps<Input, Output, Prepared, Resources = unknown> = {
  prepared: {
    input: Input;
    data: Prepared;
    project: Readonly<Record<string, unknown>>;
    facts: readonly string[];
    resources: Resources;
  };
  draft: Partial<Output>;
  setDraft(
    change: Partial<Output> | ((current: Partial<Output>) => Partial<Output>),
  ): void;
  submit(output: Output): Promise<void>;
  submitting: boolean;
  fault: string | undefined;
  place: "card" | "page";
  answer: Output | undefined;
  act?:
    | ((action: string, input?: Record<string, unknown>) => Promise<void>)
    | undefined;
  /** Writer's document approval opens a filed document by kind. */
  openDocument?: ((kind: string) => void) | undefined;
};

/** A filed document at its current version, as the host lists it to a screen. */
export type ShownDocument = {
  kind: string;
  title: string;
  artifactId: string;
  version: number;
  approvedVersion?: number;
  /** The document's own `## In short` section, as markdown, when it has one. */
  summary?: string;
};

/** The project's filed documents, and a read of one's content at a filed version. */
export type ProjectDocuments = {
  list: readonly ShownDocument[];
  read(kind: string, version: number, signal: AbortSignal): Promise<string>;
};

/** The design a screen reviews, and the design option an approval of it chooses, if any. */
export type ReviewedDesign = {
  files: Readonly<Record<string, string>>;
  version: number;
  approval: { option: string } | { unavailable: string };
};

/** A filed design concept, and the design option choosing it approves, if any. */
export type ChoosableConcept = {
  label: string;
  direction: string | undefined;
  files: Readonly<Record<string, string>>;
  version: number;
  approval: ReviewedDesign["approval"];
};

/** The reviewer a package's zip is made for. */
export type PackageReviewer = {
  name: string;
  persona: string;
  reviewerId: string;
  roundId: string;
};

/** The open project's review rounds; each change goes through the hub as the person. */
export type Reviews = {
  list(signal: AbortSignal): Promise<ApprovalRoundList>;
  start(input: StartApprovalRound): Promise<ApprovalRound>;
  decide(
    roundId: string,
    reviewerId: string,
    input: RecordReviewerDecision,
  ): Promise<ApprovalRound>;
  settle(roundId: string): Promise<ApprovalRound>;
  triage(
    roundId: string,
    itemId: string,
    input: TriageDecisionInput,
  ): Promise<ApprovalRound>;
  packageZip(version: number, reviewer: PackageReviewer): Promise<File>;
};

/** Why a review change did not go through, in the person's words, with the hub's refusal code. */
export class ReviewFault extends Error {
  readonly code: string | undefined;
  constructor(message: string, code: string | undefined) {
    super(message);
    this.code = code;
  }
}
