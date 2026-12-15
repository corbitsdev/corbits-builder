import type {
  ChoosableConcept,
  Credentials,
  ProjectDocuments,
  ReviewedDesign,
} from "@corbits-builder/plugin-ui/screen";
import { ScreenSendAt } from "./question-outcome.tsx";
import {
  use,
  useContext,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { type, type ArkErrors, type Type } from "arktype";
import type { Decision, Offer, ProjectValues } from "@corbits-builder/plugin";
import type {
  QuestionAnswer,
  QuestionScreen,
} from "@corbits-builder/schemas/conversation";
import type {
  AskedScreen,
  ShownScreen,
} from "@corbits-builder/schemas/project";
import {
  useComposerBridge,
  type PromptTake,
} from "@corbits-builder/plugin-ui/composer-bridge";
import type { DecisionControls } from "@corbits-builder/plugin-ui/screen-actions";
import { wording } from "../../../config.ts";
import { httpStatusOf } from "../../../lib/app-navigation.ts";
import { Fault } from "../../../components/primitives.tsx";
import styles from "./screen-question.module.css";

/** Reads the open project's values by name. */
export type ProjectValuesStore = {
  read: (
    keys: readonly string[],
    signal?: AbortSignal,
  ) => Promise<ProjectValues>;
};

type ReplyBox = { drafted: boolean };
export type ScreenInput = QuestionScreen["input"];
export type ScreenOutput = Extract<
  QuestionAnswer,
  { output: object }
>["output"];

/** What the room works out and supplies a screen's view, by the names a manifest lists under host. */
export type HostSupplies = {
  project: string;
  design: ReviewedDesign | null;
  earlierAnswer: ScreenOutput | undefined;
  documents: ProjectDocuments & { open: (kind: string) => void };
  designConcepts: readonly ChoosableConcept[];
  reply: ReplyBox;
  credentials: Credentials | null;
  asked: (questionId: string) => AskedScreen["data"];
  act?: (
    plugin: string,
    action: string,
    input: ScreenInput,
  ) => Promise<string | undefined>;
};

export type ViewResources = {
  design: HostSupplies["design"];
  earlierAnswer: ScreenOutput | undefined;
  documents: ProjectDocuments;
  designConcepts: readonly ChoosableConcept[];
  credentials: Credentials;
};

export type DeclaredDecision<Out> = Pick<
  Decision<never, Out, never, never>,
  "accept" | "sendBack"
>;

export type ScreenHostProps = {
  questionId: string;
  input: ScreenInput;
  output: ScreenOutput | undefined;
  projectValues: ProjectValuesStore;
  disabled: boolean;
  onAnswer: (answer: QuestionAnswer) => Promise<boolean>;
  host: HostSupplies;
};

export type ListedHostProps = {
  state: ShownScreen["state"];
  act: (
    plugin: string,
    action: string,
    input: ScreenInput,
  ) => Promise<string | undefined>;
  host: HostSupplies;
};

export type ScreenQuestionProps = {
  questionId: string;
  host: ComponentType<ScreenHostProps> | undefined;
  input: ScreenInput;
  projectValues: ProjectValuesStore | undefined;
  answer: QuestionAnswer | undefined;
  disabled: boolean;
  onAnswer: ScreenHostProps["onAnswer"];
  supplies: HostSupplies | undefined;
};

type Click =
  | { is: "idle" }
  | { is: "acting" }
  | { is: "failed"; reason: string };

type ScreenProject = {
  shown: ProjectValues | undefined;
  unreadable: boolean;
};

const text = wording.questions;
export const projectFacts: readonly string[] = [];

export const SUPPLIED: ReadonlySet<string> = new Set<keyof ViewResources>([
  "design",
  "earlierAnswer",
  "documents",
  "designConcepts",
  "credentials",
]);

const DraftRecord = type("object");
const EMPTY_PROJECT: ProjectValues = {};
const projectReadCache = new WeakMap<
  ProjectValuesStore["read"],
  Map<string, Promise<ScreenProject>>
>();

const isDraft = <Out,>(
  saved: unknown,
  errors: ArkErrors,
): saved is Partial<Out> =>
  DraftRecord.allows(saved) &&
  errors.every(
    (error) =>
      (error.code === "required" && error.path.length === 1) ||
      error.code === "pattern" ||
      error.code === "minLength",
  );

export const draftOf =
  <Out,>(output: Type<Out>) =>
  (saved: unknown): Partial<Type<Out>["infer"]> | undefined => {
    const checked = output(saved);
    if (!(checked instanceof type.errors)) return checked;
    if (isDraft<Type<Out>["infer"]>(saved, checked)) return saved;
    return undefined;
  };

export function unsentScreenKeyFor(
  project: string,
  handle: string,
  usesDesign: boolean,
  design?: ReviewedDesign | null,
): string {
  if (usesDesign && design !== undefined && design !== null) {
    return `unsent:screen:${project}:${handle}:v${String(design.version)}`;
  }
  return `unsent:screen:${project}:${handle}`;
}

export function useScreenAction(
  plugin: string | undefined,
  act: ListedHostProps["act"] | undefined,
  disabled = false,
) {
  const [click, setClick] = useState<Click>({ is: "idle" });
  const run =
    !disabled && plugin !== undefined && act !== undefined
      ? async (action: string, input: ScreenInput = {}) => {
          setClick({ is: "acting" });
          const reason = await act(plugin, action, input);
          setClick(
            reason === undefined ? { is: "idle" } : { is: "failed", reason },
          );
          return reason === undefined;
        }
      : undefined;
  return {
    acting: click.is === "acting",
    fault: click.is === "failed" ? click.reason : undefined,
    reset: () => setClick({ is: "idle" }),
    run,
  };
}

export function useSendState(
  settled: boolean,
  sending: boolean,
  fault: string | undefined,
): ReactNode {
  const sendAt = useContext(ScreenSendAt);
  useEffect(() => {
    if (sendAt === null || settled) return;
    sendAt({ sending, fault });
    return () => sendAt(undefined);
  }, [sendAt, settled, sending, fault]);
  if (fault === undefined || sendAt !== null) return null;
  return <Fault>{fault}</Fault>;
}

function pendingItems<Out>(
  decision: DeclaredDecision<Out>,
  sendBack: Out | undefined,
): string | null {
  if (
    decision.sendBack === undefined ||
    sendBack === undefined ||
    sendBack === null
  )
    return null;
  const { items, one, many } = decision.sendBack;
  const held = sendBack[items];
  const count = Array.isArray(held) ? held.length : 0;
  if (count === 0) return null;
  return text.items(count, one, many);
}

export function sentBack<Out>(
  note: string,
  sendBack: Out,
  message: string | undefined,
): Out {
  if (message === undefined) return sendBack;
  return Object.assign({}, sendBack, { [note]: message });
}

export function decisionControls<Out>(
  decision: DeclaredDecision<Out>,
  offer: Offer<Out> | undefined,
  room: { drafted: boolean; accept: (output: Out) => void },
): DecisionControls {
  const accept = offer?.accept;
  const accepted =
    accept !== undefined && "output" in accept ? accept.output : undefined;
  return {
    accept: decision.accept,
    onAccept: accepted === undefined ? null : () => room.accept(accepted),
    unavailable:
      accept !== undefined && "unavailable" in accept
        ? accept.unavailable
        : undefined,
    pending: pendingItems(decision, offer?.sendBack),
    drafted: room.drafted,
  };
}

export function usePromptSendBack<Out>(
  settled: boolean,
  decision: DeclaredDecision<Out> | undefined,
  offer: Offer<Out> | undefined,
  answerWith: (chosen: Out) => Promise<boolean>,
) {
  const pending =
    decision === undefined ? null : pendingItems(decision, offer?.sendBack);
  const staging =
    !settled &&
    decision?.sendBack !== undefined &&
    offer?.sendBack !== undefined;
  const note = decision?.sendBack?.note;
  const offered = offer?.sendBack;
  const sendBack = (message: string | undefined): Promise<boolean> => {
    if (note === undefined || offered === undefined)
      return Promise.resolve(false);
    return answerWith(sentBack(note, offered, message));
  };
  let take: PromptTake | undefined;
  let label: string | null = null;
  if (staging) {
    take = (words) => {
      if (words !== "") return sendBack(words);
      if (pending === null) return false;
      return sendBack(undefined);
    };
    if (pending !== null) label = text.sendBack(pending);
  }
  useComposerBridge({ send: take, sendLabel: label });
}

const projectDocumentsCache = new WeakMap<
  HostSupplies["documents"],
  ProjectDocuments
>();

function projectDocumentsOf(
  documents: HostSupplies["documents"],
): ProjectDocuments {
  let cached = projectDocumentsCache.get(documents);
  if (cached === undefined) {
    cached = {
      list: documents.list,
      read: (kind, version, signal) => documents.read(kind, version, signal),
      files: (kind, version) => documents.files(kind, version),
      packageZip: (version, options) => documents.packageZip(version, options),
    };
    projectDocumentsCache.set(documents, cached);
  }
  return cached;
}

export function resourcesOf(
  host: HostSupplies,
  earlierAnswer: ScreenOutput | undefined,
): ViewResources | undefined {
  if (host.credentials === null) return undefined;
  return {
    design: host.design,
    earlierAnswer,
    documents: projectDocumentsOf(host.documents),
    designConcepts: host.designConcepts,
    credentials: host.credentials,
  };
}

function isTransientAuthOrAbort(cause: unknown): boolean {
  if (cause instanceof DOMException && cause.name === "AbortError") return true;
  return cause instanceof Error && httpStatusOf(cause) === 401;
}

async function readScreenProject(
  reads: readonly string[],
  read: ProjectValuesStore["read"],
): Promise<ScreenProject> {
  try {
    return { shown: await read(reads), unreadable: false };
  } catch (cause) {
    // A 401 triggers sign-out and an abort is superseded; keep the loading state rather than
    // flashing "This question cannot be shown here".
    if (isTransientAuthOrAbort(cause)) {
      return { shown: undefined, unreadable: false };
    }
    return { shown: undefined, unreadable: true };
  }
}

function projectReadKey(
  handle: string,
  questionId: string,
  reads: readonly string[],
): string {
  return `${handle}\0${questionId}\0${reads.join("\0")}`;
}

function cachedProjectRead(
  handle: string,
  questionId: string,
  reads: readonly string[],
  read: ProjectValuesStore["read"],
): Promise<ScreenProject> {
  let byKey = projectReadCache.get(read);
  if (byKey === undefined) {
    byKey = new Map();
    projectReadCache.set(read, byKey);
  }
  const readsKey = projectReadKey(handle, questionId, reads);
  let pending = byKey.get(readsKey);
  if (pending === undefined) {
    pending = readScreenProject(reads, read);
    byKey.set(readsKey, pending);
  }
  return pending;
}

export function useScreenProject(
  handle: string,
  questionId: string,
  reads: readonly string[],
  projectValues: ProjectValuesStore,
  settled: boolean,
): ScreenProject {
  const skip = settled || reads.length === 0;
  const pending = skip
    ? undefined
    : cachedProjectRead(handle, questionId, reads, projectValues.read);
  const result =
    pending === undefined
      ? { shown: EMPTY_PROJECT, unreadable: false }
      : use(pending);
  useEffect(() => {
    if (skip || result.shown !== undefined || pending === undefined) return;
    const evict = () => {
      const byKey = projectReadCache.get(projectValues.read);
      const key = projectReadKey(handle, questionId, reads);
      if (byKey?.get(key) === pending) byKey.delete(key);
    };
    // Evict failed/aborted reads after commit so transient or auth errors are never permanently cached.
    evict();
    return evict;
  }, [
    skip,
    result.shown,
    pending,
    handle,
    questionId,
    reads,
    projectValues.read,
  ]);
  return result;
}

export function ScreenLoading() {
  return (
    <div
      className={styles.loading}
      data-slot="screen-loading"
      role="status"
      aria-label={text.screenLoading}
    >
      <span aria-hidden="true" />
      <span aria-hidden="true" />
      <span aria-hidden="true" />
    </div>
  );
}
