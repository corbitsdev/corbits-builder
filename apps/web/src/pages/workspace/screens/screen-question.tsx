import type {
  ChoosableConcept,
  Credentials,
  ReviewedDesign,
  ScreenViewProps,
  ProjectDocuments,
} from "@corbits-builder/plugin-ui/screen";
import { useQuestionOutcome } from "./question-outcome.tsx";
import {
  Suspense,
  createContext,
  use,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { type, type ArkErrors, type Type } from "arktype";
import {
  screenPlacement,
  validateInput,
  validateOutput,
  type Decision,
  type Offer,
  type ProjectValues,
  type Screen,
  type ScreenActionBuilder,
  type Shown,
} from "@corbits-builder/plugin";
import { QuestionAnswer } from "@corbits-builder/schemas/conversation";
import {
  ActionsSlot,
  PromptAction,
  ScreenActions,
  ScreenDecision,
  ScreenRow,
  usePromptPlaceholder,
  usePromptSend,
  type DecisionControls,
  type PromptTake,
} from "@corbits-builder/plugin-ui/screen-actions";
import { SettledFrame } from "@corbits-builder/plugin-ui/screen-card";
import { wording } from "../../../config.ts";
import { Fault, InlineNote } from "../../../components.jsx";
import { CommentCard, type CommentCardProps } from "../comment-card.tsx";
import { MockupFrame, type MockupFrameProps } from "../design/mockup-frame.tsx";
import { SettledReply, useAnswer } from "./questions-card.tsx";
import styles from "./screen-question.module.css";

/**
 * The room already shows what the screen waiting in the box is about, such as the document it asks
 * to approve, so the box holds only the screen's decision.
 */
export const ActionOnly = createContext(false);

const text = wording.questions;

// The project's facts, which gate options such as paid fonts. None reach the interface yet.
const projectFacts: readonly string[] = [];

/** Reads the open project's values by name. */
export type ProjectValuesStore = {
  read(keys: readonly string[], signal?: AbortSignal): Promise<ProjectValues>;
};

/** What the room works out and supplies a screen's view, by the names a manifest lists under host. */
export type HostSupplies = {
  /** The live draft while a designer works, else the newest filed design or design option. */
  design: ReviewedDesign | null;
  /** The output of the latest question the coordinator asked with the same screen, if answered. */
  earlierAnswer: unknown;
  /** The project's filed documents, a read of one, and a way to open one over the room by its kind. */
  documents: ProjectDocuments & { open(kind: string): void };
  /** The filed design concepts the person has yet to choose between, in the order they were asked about. */
  designConcepts: readonly ChoosableConcept[];
  /** The room's prompt box, as a screen's decision sees it. Only the host reads it, never a view. */
  reply: ReplyBox;
  /** Saves and reads a plugin's credentials in the project and its workspace; null until both are
   * read. */
  credentials: Credentials | null;
  /**
   * What the hub prepared for the screen of the question by this signal, for a screen that
   * prepares from the project; undefined until the hub has read it.
   */
  asked: (signalName: string) => unknown;
  /** Runs a named action of a plugin on the open project, returning a fault message on refusal. */
  act?: (
    plugin: string,
    action: string,
    input: Record<string, unknown>,
  ) => Promise<string | undefined>;
  /** Approves a filed artifact at the shown version from a passive screen, returning a fault on refusal. */
  approve?: ((shown: Shown) => Promise<string | undefined>) | undefined;
};

export type ViewResources = {
  design: HostSupplies["design"];
  /** A design bundle drawn in the design pane's own sandboxed frame. */
  mockupFrame: ComponentType<MockupFrameProps>;
  /** The card a comment is written and kept in on the project's pages. */
  commentCard: ComponentType<CommentCardProps>;
  earlierAnswer: unknown;
  documents: ProjectDocuments;
  designConcepts: readonly ChoosableConcept[];
  credentials: Credentials;
};

/** The room's prompt box, as a screen's decision sees it. */
type ReplyBox = {
  /** The box holds more than whitespace. */
  drafted: boolean;
};

const SUPPLIED: ReadonlySet<string> = new Set<keyof ViewResources>([
  "design",
  "mockupFrame",
  "commentCard",
  "earlierAnswer",
  "documents",
  "designConcepts",
  "credentials",
]);

/** What a decision says of itself, apart from its offer. */
type Declared<Out> = Pick<
  Decision<unknown, Out, unknown, unknown>,
  "accept" | "sendBack"
>;

const DraftRecord = type("Record<string, unknown>");

// Draft text may be unfinished; output validation still gates every submission.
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

/** What the person chose so far, read back through the screen's own output schema; undefined if it does not fit. */
export const draftOf =
  <Out,>(output: Type<Out>) =>
  (saved: unknown): Partial<Type<Out>["infer"]> | undefined => {
    const checked = output(saved);
    if (!(checked instanceof type.errors)) return checked;
    if (isDraft<Type<Out>["infer"]>(saved, checked)) return saved;
    return undefined;
  };

export type ScreenHostProps = {
  /** The question's signal, which keys what the person has chosen so far. */
  signalName: string;
  input: Record<string, unknown>;
  output: Record<string, unknown> | undefined;
  projectValues: ProjectValuesStore;
  disabled: boolean;
  onAnswer: (answer: QuestionAnswer) => Promise<boolean>;
  host: HostSupplies;
};

export type ListedHostProps = {
  state: unknown;
  act: (
    plugin: string,
    action: string,
    input: Record<string, unknown>,
  ) => Promise<string | undefined>;
  host: HostSupplies;
};

type Click =
  | { is: "idle" }
  | { is: "acting" }
  | { is: "failed"; reason: string };

function useScreenAction(
  plugin: string | undefined,
  act: ListedHostProps["act"] | undefined,
  disabled = false,
) {
  const [click, setClick] = useState<Click>({ is: "idle" });
  let run:
    | ((action: string, input?: Record<string, unknown>) => Promise<void>)
    | undefined;
  if (!disabled && plugin !== undefined && act !== undefined) {
    run = async (action: string, input: Record<string, unknown> = {}) => {
      setClick({ is: "acting" });
      const reason = await act(plugin, action, input);
      if (reason === undefined) {
        setClick({ is: "idle" });
        return;
      }
      setClick({ is: "failed", reason });
    };
  }
  let fault: string | undefined;
  if (click.is === "failed") fault = click.reason;
  return {
    acting: click.is === "acting",
    fault,
    reset: () => setClick({ is: "idle" }),
    run,
  };
}

export type ScreenQuestionProps = {
  signalName: string;
  host: ComponentType<ScreenHostProps> | undefined;
  input: Record<string, unknown>;
  projectValues: ProjectValuesStore | undefined;
  answer: QuestionAnswer | undefined;
  disabled: boolean;
  onAnswer: ScreenHostProps["onAnswer"];
  supplies: HostSupplies | undefined;
};

/**
 * Send in the prompt box while a decision has feedback pending. It sends the feedback, with any
 * typed words as a note, and its label names the feedback. With no words and no feedback there's
 * nothing to send.
 */
function usePromptSendBack<Out>(
  settled: boolean,
  decision: Declared<Out> | undefined,
  offer: Offer<Out> | undefined,
  answerWith: (chosen: Out) => Promise<boolean>,
) {
  const pending =
    decision === undefined ? null : pendingItems(decision, offer?.sendBack);
  // The prompt box sends the feedback back only where the decision sends it back as output.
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
  const back: {
    take: PromptTake | undefined;
    label: string | null;
    placeholder: string | undefined;
  } = !staging
    ? { take: undefined, label: null, placeholder: undefined }
    : {
        take: (words) =>
          words === "" && pending === null
            ? false
            : sendBack(words === "" ? undefined : words),
        label: pending === null ? null : text.sendBack(pending),
        placeholder: pending === null ? undefined : text.sendBackReply(pending),
      };
  usePromptSend(back.take, back.label);
  usePromptPlaceholder(back.placeholder);
}

/** The pending items an offer would send back, in the decision's words; null while there are none. */
function pendingItems<Out>(
  decision: Declared<Out>,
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

/** The controls a screen's decision gets from what it offers and the prompt box holds. */
export function decisionControls<Out>(
  decision: Declared<Out>,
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

/** The answer sending back gives: the offered output, with the typed note in the decision's field. */
export function sentBack<Out>(
  note: string,
  sendBack: Out,
  message: string | undefined,
): Out {
  if (message === undefined) return sendBack;
  return Object.assign({}, sendBack, { [note]: message });
}

/** What the host supplies a view; undefined until the place a credential is saved to is read. */
function resourcesOf(
  host: HostSupplies,
  earlierAnswer: unknown,
): ViewResources | undefined {
  if (host.credentials === null) return undefined;
  return {
    design: host.design,
    mockupFrame: MockupFrame,
    commentCard: CommentCard,
    earlierAnswer,
    documents: {
      list: host.documents.list,
      read: host.documents.read,
      packageZip: host.documents.packageZip,
    },
    designConcepts: host.designConcepts,
    credentials: host.credentials,
  };
}

type ScreenProject = {
  shown: ProjectValues | undefined;
  unreadable: boolean;
};

const EMPTY_PROJECT: ProjectValues = {};
const projectReadCache = new WeakMap<
  ProjectValuesStore["read"],
  Map<string, Promise<ScreenProject>>
>();

async function readScreenProject(
  handle: string,
  reads: readonly string[],
  read: ProjectValuesStore["read"],
): Promise<ScreenProject> {
  try {
    return { shown: await read(reads), unreadable: false };
  } catch (cause) {
    console.warn(`${handle} could not read the project's values.`, cause);
    return { shown: undefined, unreadable: true };
  }
}

function projectReadKey(
  handle: string,
  signalName: string,
  reads: readonly string[],
): string {
  return `${handle}\0${signalName}\0${reads.join("\0")}`;
}

function cachedProjectRead(
  handle: string,
  signalName: string,
  reads: readonly string[],
  read: ProjectValuesStore["read"],
): Promise<ScreenProject> {
  let byKey = projectReadCache.get(read);
  if (byKey === undefined) {
    byKey = new Map();
    projectReadCache.set(read, byKey);
  }
  const readsKey = projectReadKey(handle, signalName, reads);
  let pending = byKey.get(readsKey);
  if (pending === undefined) {
    pending = readScreenProject(handle, reads, read);
    byKey.set(readsKey, pending);
  }
  return pending;
}

function evictProjectRead(
  handle: string,
  signalName: string,
  reads: readonly string[],
  read: ProjectValuesStore["read"],
): void {
  projectReadCache.get(read)?.delete(projectReadKey(handle, signalName, reads));
}

function useScreenProject(
  handle: string,
  signalName: string,
  reads: readonly string[],
  projectValues: ProjectValuesStore,
  settled: boolean,
): ScreenProject {
  // The hub refuses a read of no names, and a screen that reads none needs no read.
  // Once answered, the project already holds the answer, so the settled screen draws from it alone.
  const skip = settled || reads.length === 0;
  const result = skip
    ? { shown: EMPTY_PROJECT, unreadable: false }
    : use(cachedProjectRead(handle, signalName, reads, projectValues.read));
  // Evict a failed read on unmount so a transient network error does not stay cached for the tab's lifetime.
  useEffect(() => {
    if (skip || !result.unreadable) return;
    return () => {
      evictProjectRead(handle, signalName, reads, projectValues.read);
    };
  }, [skip, result.unreadable, handle, signalName, reads, projectValues.read]);
  return result;
}

/** One plugin's screen action, by its name such as "designer pick-fonts", typed end to end, behind props every screen shares. */
export function screenHost<In, Out, Data, Prepared>(
  handle: string,
  builder: ScreenActionBuilder,
  plugin: {
    screen: Screen<In, Out, Data, Prepared, ViewResources>;
    view: ComponentType<
      ScreenViewProps<
        Type<In>["infer"],
        Type<Out>["infer"],
        Prepared,
        ViewResources
      >
    >;
    data: Type<Data>["infer"];
  },
  pluginHandle?: string,
): ComponentType<ScreenHostProps> {
  const { screen, view: View, data } = plugin;
  const readDraft = draftOf(screen.output);
  const { reads = [], host: supplied = [] } = builder;
  const promptBox = screenPlacement(screen).promptBox;
  const decision = promptBox?.decision;
  const offerOf = (
    input: Type<In>["infer"],
    data: Prepared,
    resources: ViewResources | undefined,
    draft: Partial<Type<Out>["infer"]>,
  ) =>
    decision === undefined || resources === undefined
      ? undefined
      : decision.offer({ input, data, resources, draft });
  const unknown = supplied.find((name) => !SUPPLIED.has(name));
  if (unknown !== undefined)
    throw new Error(
      `${handle} asks for ${unknown}, which this interface does not supply.`,
    );

  function ScreenHostContent({
    signalName,
    input,
    output,
    projectValues,
    disabled,
    onAnswer,
    host,
  }: ScreenHostProps) {
    const outcome = useQuestionOutcome(signalName);
    const answering = useAnswer(
      `unsent:screen:${signalName}`,
      readDraft,
      onAnswer,
    );
    const settled = output !== undefined;
    const { shown, unreadable } = useScreenProject(
      handle,
      signalName,
      reads,
      projectValues,
      settled,
    );
    const screenAction = useScreenAction(pluginHandle, host.act, settled);
    const busy =
      answering.sending ||
      outcome?.kind === "sending" ||
      screenAction.acting ||
      disabled;
    // `validate` says whether the screen can be asked of the project as it stands. An answered one
    // is no longer asked, and its project has moved on: after a take-down nothing is published.
    const { validate: _asks, ...unasked } = screen;
    const checked =
      shown === undefined
        ? undefined
        : validateInput(handle, settled ? unasked : screen, input, data, shown);
    const valid = checked?.ok === true ? checked : undefined;
    // A screen that prepares from the project draws once the hub's read of the plan brings it.
    const prepared =
      screen.fromProject === undefined
        ? valid?.prepared
        : (host.asked(signalName) as Prepared | undefined);
    const resources = resourcesOf(host, host.earlierAnswer);
    const draft = answering.draft ?? {};
    const offer =
      settled || valid === undefined || prepared === undefined
        ? undefined
        : offerOf(valid.input, prepared, resources, draft);
    const answerWith = (chosen: Type<Out>["infer"]) => {
      const result = validateOutput(handle, screen, chosen);
      if (!result.ok) throw new Error(result.text);
      return answering.send(QuestionAnswer.assert({ output: result.output }));
    };
    usePromptSendBack(settled, decision, offer, answerWith);

    if (unreadable) return <InlineNote>{text.screenUnavailable}</InlineNote>;
    if (shown === undefined || checked === undefined || resources === undefined)
      return <ScreenLoading />;
    const answered =
      output === undefined ? undefined : validateOutput(handle, screen, output);
    if (!checked.ok || answered?.ok === false)
      return <InlineNote>{text.screenUnavailable}</InlineNote>;
    if (prepared === undefined)
      return screen.fromProject === undefined ? (
        <InlineNote>{text.screenUnavailable}</InlineNote>
      ) : (
        <ScreenLoading />
      );

    const submit = async (chosen: Type<Out>["infer"]) => {
      screenAction.reset();
      await answerWith(chosen);
    };
    const answerFault =
      outcome !== undefined && "fault" in outcome ? outcome.fault : undefined;
    const fault = screenAction.fault ?? answerFault;
    const view = (
      <View
        prepared={{
          input: checked.input,
          data: prepared,
          project: shown,
          facts: projectFacts,
          resources,
        }}
        draft={draft}
        setDraft={(change) =>
          answering.change((current) => {
            const draft: Partial<Type<Out>["infer"]> =
              current === undefined ? {} : current;
            return Object.assign(
              {},
              draft,
              typeof change === "function" ? change(draft) : change,
            );
          })
        }
        submit={submit}
        submitting={busy}
        answer={answered?.output}
        place="card"
        fault={fault}
        act={screenAction.run}
        openDocument={
          supplied.includes("documents") ? host.documents.open : undefined
        }
      />
    );
    if (settled)
      return (
        <SettledFrame
          title={text.screenAnswered}
          untitled
          ended="answered"
          focus={answering.sending}
        >
          {view}
        </SettledFrame>
      );
    let controls: DecisionControls | null = null;
    if (decision !== undefined) {
      controls = decisionControls(decision, offer, {
        drafted: host.reply.drafted,
        accept: (chosen) => void submit(chosen),
      });
    }
    return (
      <ScreenFrame
        busy={busy}
        cancel={() => void answering.send({ reply: text.cancelReply })}
        controls={controls}
        fault={fault}
        hasOffer={offer !== undefined}
        smallBox={promptBox?.size === "sm"}
        view={view}
      />
    );
  }

  return function ScreenHost(props) {
    return (
      <Suspense fallback={<ScreenLoading />}>
        <ScreenHostContent {...props} />
      </Suspense>
    );
  };
}

/**
 * Placeholder rows at a screen card's inset, so the box opens near the card's size before the view
 * loads. The heading is a row too, because some screens word it from the data being loaded.
 */
function ScreenLoading() {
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

// Buttons drawn elsewhere, such as in the prompt box, leave the screen's inert hold, so they
// take it again there.
function holdInert(
  busy: boolean,
  place: ((buttons: ReactNode) => ReactNode) | null,
): ((buttons: ReactNode) => ReactNode) | null {
  if (place === null) return null;
  return (buttons: ReactNode) =>
    place(
      <div className={styles.screen} inert={busy}>
        {buttons}
      </div>,
    );
}

function ScreenFrame({
  busy,
  cancel,
  controls,
  fault,
  hasOffer,
  smallBox,
  view,
}: {
  busy: boolean;
  cancel: (() => void) | null;
  controls: DecisionControls | null;
  fault: string | undefined;
  hasOffer: boolean;
  smallBox: boolean;
  view: ReactNode;
}) {
  const slot = useContext(ActionsSlot);
  const action = useContext(PromptAction);
  const actionOnly = useContext(ActionOnly);
  // In the prompt box the person's own words are the way out, so there is no Cancel.
  let cancelAction: { label: string; onCancel: () => void } | null = null;
  if (slot === null && cancel !== null) {
    cancelAction = { label: text.cancel, onCancel: cancel };
  }
  let faultNode: ReactNode = null;
  if (fault !== undefined) faultNode = <Fault>{fault}</Fault>;
  let bodyNode: ReactNode = view;
  if (actionOnly) bodyNode = null;
  let extraActions: ReactNode = null;
  if (controls !== null && hasOffer && (actionOnly || smallBox)) {
    extraActions = <ScreenActions />;
  }
  return (
    <ScreenRow value={{ cancel: cancelAction, fault: faultNode, back: null }}>
      <ActionsSlot value={holdInert(busy, slot)}>
        <PromptAction value={holdInert(busy, action)}>
          <ScreenDecision value={controls}>
            {/* While an answer is on its way the whole screen takes no input, whatever it draws. */}
            <div className={styles.screen} inert={busy}>
              {bodyNode}
              {extraActions}
            </div>
          </ScreenDecision>
        </PromptAction>
      </ActionsSlot>
    </ScreenRow>
  );
}

export function listedHost(
  name: string,
  plugin: string,
  View: ComponentType<
    ScreenViewProps<unknown, unknown, unknown, ViewResources>
  >,
  options?: {
    builder?: ScreenActionBuilder;
    screen?: Screen<unknown, unknown, unknown, unknown, ViewResources>;
  },
): ComponentType<ListedHostProps> {
  const supplied = options?.builder?.host ?? [];
  const screen = options?.screen;
  let promptBox = null;
  if (screen !== undefined) promptBox = screenPlacement(screen).promptBox;
  const decision = promptBox?.decision;

  return function ListedHost({ state, act, host }) {
    const screenAction = useScreenAction(plugin, act);
    const stateKey = JSON.stringify(state);
    const approvingRef = useRef(false);
    const [approving, setApproving] = useState(false);
    const [approveFault, setApproveFault] = useState<string | undefined>(
      undefined,
    );
    const [draft, setDraft] = useState<Partial<unknown>>({});
    // Keep the decision locked after a successful approval until the hub sends a new state or unmounts it.
    useEffect(() => {
      approvingRef.current = false;
      setApproving(false);
      setApproveFault(undefined);
    }, [stateKey]);
    const resources = resourcesOf(host, undefined);
    if (resources === undefined) return <ScreenLoading />;

    let input: unknown = {};
    if (screen !== undefined) {
      const parsedInput = screen.input(state);
      if (parsedInput instanceof type.errors) {
        if (decision !== undefined)
          return <InlineNote>{text.screenUnavailable}</InlineNote>;
      } else {
        input = parsedInput;
      }
    }

    let openDocument: HostSupplies["documents"]["open"] | undefined;
    if (supplied.includes("documents")) openDocument = host.documents.open;

    const busy = screenAction.acting || approving;
    const fault = screenAction.fault ?? approveFault;

    const canApprove =
      screen?.approves !== undefined && host.approve !== undefined;
    const accept = async (chosen: unknown) => {
      if (approvingRef.current || screen === undefined) return;
      screenAction.reset();
      const checked = validateOutput(name, screen, chosen);
      if (!checked.ok) throw new Error(checked.text);
      if (screen.approves === undefined || host.approve === undefined)
        throw new Error(`${name} cannot approve without an approval handler.`);
      const [only, ...rest] = screen.approves(checked.output);
      if (only === undefined || rest.length > 0)
        throw new Error(`${name} approves one document at a time.`);
      approvingRef.current = true;
      setApproving(true);
      setApproveFault(undefined);
      let reason: string | undefined;
      try {
        reason = await host.approve(only);
      } catch (cause) {
        approvingRef.current = false;
        setApproving(false);
        throw cause;
      }
      if (reason !== undefined) {
        approvingRef.current = false;
        setApproving(false);
        setApproveFault(reason);
      }
    };

    const view = (
      <View
        prepared={{
          input,
          data: state,
          project: {},
          facts: projectFacts,
          resources,
        }}
        draft={draft}
        setDraft={(change) =>
          setDraft((current) => {
            if (typeof change === "function") return change(current);
            return change;
          })
        }
        submit={async (chosen) => {
          if (decision !== undefined && canApprove) {
            await accept(chosen);
            return;
          }
          throw new Error(`${name} answers no question.`);
        }}
        submitting={busy}
        answer={undefined}
        place="card"
        fault={fault}
        act={screenAction.run}
        openDocument={openDocument}
      />
    );
    if (decision === undefined || !canApprove) return view;

    const offer = decision.offer({
      input,
      data: state,
      resources,
      draft,
    });
    return (
      <ScreenFrame
        busy={busy}
        cancel={null}
        controls={decisionControls(decision, offer, {
          drafted: host.reply.drafted,
          accept: (chosen) => void accept(chosen),
        })}
        fault={fault}
        hasOffer={offer !== undefined}
        smallBox={promptBox?.size === "sm"}
        view={view}
      />
    );
  };
}

/** The screen, or a plain notice when it has no view or no project to read. */
export function ScreenQuestion({
  signalName,
  host: Host,
  input,
  projectValues,
  answer,
  disabled,
  onAnswer,
  supplies,
}: ScreenQuestionProps) {
  if (answer !== undefined && "reply" in answer)
    return <SettledReply reply={answer.reply} sent={false} />;
  if (
    Host === undefined ||
    projectValues === undefined ||
    supplies === undefined
  )
    return (
      <SettledFrame title={text.title} ended="waiting">
        <p>{text.screenUnavailable}</p>
      </SettledFrame>
    );
  return (
    <Host
      signalName={signalName}
      input={input}
      output={
        answer !== undefined && "output" in answer ? answer.output : undefined
      }
      projectValues={projectValues}
      disabled={disabled}
      onAnswer={onAnswer}
      host={supplies}
    />
  );
}
