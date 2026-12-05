import type {
  ApprovalRound,
  ApprovalRoundList,
  RecordReviewerDecision,
  StartApprovalRound,
  TriageDecisionInput,
} from "@corbits-builder/schemas/approval-round";
import type { HttpCredentialDeclaration } from "@corbits-builder/plugin";
import type {
  PersonServerKeyState,
  PluginSignInDisconnected,
  PluginSignInStarted,
  PluginSignInState,
  ServerAddress,
  ServerKeyIssue,
} from "@corbits-builder/schemas/settings";

/** A sign-in saved in the project: the account it connected and that account's id, if the
 * provider named them, and whether the provider stopped accepting it, so the person must sign in
 * again. */
export type SavedSignIn = {
  account: string | undefined;
  accountId: string | undefined;
  signedOut: boolean;
};

/**
 * The host's `credentials` supply: saving and reading a plugin's credentials in the open project
 * and its workspace, so a view never calls the hub or learns a tenant. Each call names the
 * credential as its plugin declares it. Nothing it returns holds a secret.
 *
 * A refused call rejects with an `Error` whose `message` is the refusal's code, which the forms
 * put in words.
 */
export type Credentials = {
  apiKey: {
    save(
      scope: "project" | "workspace",
      name: string,
      sending: Pick<HttpCredentialDeclaration, "origin" | "sends">,
      key: string,
    ): Promise<void>;
  };
  /** A sign-in belongs to the project only, because a token that can spend money is not shared
   * across a workspace. */
  signIn: {
    /** Undefined when the project has no sign-in, or has a pasted key instead. */
    saved(name: string): Promise<SavedSignIn | undefined>;
    start(name: string): Promise<PluginSignInStarted>;
    status(id: string): Promise<PluginSignInState>;
    cancel(id: string): Promise<PluginSignInState>;
    /** Revokes the saved sign-in at its provider and in the project. */
    disconnect(name: string): Promise<PluginSignInDisconnected>;
  };
  /** A server key belongs to the project only. Saved in the workspace, it would give every
   * project's runs root on the server. */
  serverKey: {
    /** The server the project is connected to, or the key the person was given to connect one.
     * Undefined when there is neither. Reading does not make a key. */
    held(name: string): Promise<PersonServerKeyState | undefined>;
    issue(name: string, ask?: ServerKeyIssue): Promise<PersonServerKeyState>;
    /** Has the hub prove the issued key on `server` and save it for the project. */
    connect(name: string, server: ServerAddress): Promise<PersonServerKeyState>;
  };
};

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
