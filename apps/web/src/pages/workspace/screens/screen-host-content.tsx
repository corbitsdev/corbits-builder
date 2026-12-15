import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { type, type Type } from "arktype";
import {
  surfacePlacement,
  validateInput,
  validateOutput,
  type Offer,
  type Surface,
  type SurfaceActionBuilder,
} from "@corbits-builder/plugin";
import { QuestionAnswer } from "@corbits-builder/schemas/conversation";
import {
  ComposerBridgeContext,
  ComposerBridgeProvider,
  type ComposerBridge,
} from "@corbits-builder/plugin-ui/composer-bridge";
import {
  ScreenActions,
  ScreenDecision,
  ScreenRow,
} from "@corbits-builder/plugin-ui/screen-actions";
import {
  ScreenSettled,
  ScreenSettledLine,
  SettledFrame,
} from "@corbits-builder/plugin-ui/screen-card";
import { wording } from "../../../config.ts";
import { InlineNote } from "../../../components/primitives.tsx";
import { useQuestionOutcome } from "./question-outcome.tsx";
import { useAnswer } from "./questions-card.tsx";
import {
  ScreenLoading,
  decisionControls,
  draftOf,
  projectFacts,
  resourcesOf,
  unsentScreenKeyFor,
  usePromptSendBack,
  useScreenAction,
  useScreenProject,
  useSendState,
  type DeclaredDecision,
  type ScreenHostProps,
  type ViewResources,
} from "./screen-host-helpers.tsx";
import styles from "./screen-question.module.css";

/**
 * The room already shows what the screen waiting in the box is about, such as the document it asks
 * to approve, so the box holds only the screen's decision.
 */
export const ActionOnly = createContext(false);

const text = wording.questions;

export type ScreenHostConfig<In, Out, Prepared> = {
  handle: string;
  builder: SurfaceActionBuilder;
  screen: Surface<In, Out, Prepared, ViewResources>;
  view: ComponentType<
    ScreenViewProps<
      Type<In>["infer"],
      Type<Out>["infer"],
      Prepared,
      ViewResources
    >
  >;
  pluginHandle: string | undefined;
  reads: readonly string[];
  supplied: readonly string[];
  usesDesign: boolean;
  readDraft: ReturnType<typeof draftOf<Out>>;
  decision: DeclaredDecision<Type<Out>["infer"]> | undefined;
  promptBoxSize: "sm" | "md" | undefined;
};

function OpenScreenFrame<Out>({
  busy,
  rowFault,
  decision,
  offer,
  drafted,
  promptBoxSize,
  onCancel,
  onAccept,
  view,
}: {
  busy: boolean;
  rowFault: ReactNode;
  decision: DeclaredDecision<Out> | undefined;
  offer: Offer<Out> | undefined;
  drafted: boolean;
  promptBoxSize: "sm" | "md" | undefined;
  onCancel: () => void;
  onAccept: (chosen: Out) => void;
  view: ReactNode;
}) {
  const bridge = useContext(ComposerBridgeContext);
  const slot = bridge?.renderActions ?? null;
  const action = bridge?.renderPrimaryAction ?? null;
  const actionOnly = useContext(ActionOnly);
  const [decisionBlock, setDecisionBlock] = useState<string | undefined>(
    undefined,
  );
  const baseDecision =
    decision === undefined
      ? null
      : decisionControls(decision, offer, {
          drafted,
          accept: onAccept,
        });
  const activeDecision =
    baseDecision === null || decisionBlock === undefined
      ? baseDecision
      : {
          ...baseDecision,
          accept: decisionBlock,
          onAccept: null,
        };
  const held = (place: ((buttons: ReactNode) => ReactNode) | null) =>
    place === null
      ? null
      : (buttons: ReactNode) =>
          place(
            <div className={styles.screen} inert={busy}>
              {buttons}
            </div>,
          );
  const heldSlot = held(slot);
  const heldAction = held(action);
  const frameBridge = useMemo<ComposerBridge>(
    () => ({
      renderActions: heldSlot,
      renderPrimaryAction: heldAction,
      setPlaceholder: bridge?.setPlaceholder ?? null,
      setOffer: bridge?.setOffer ?? null,
      setAsk: bridge?.setAsk ?? null,
      setTokens: bridge?.setTokens ?? null,
      setDecisionBlock,
    }),
    [heldSlot, heldAction, bridge],
  );
  return (
    <ScreenRow
      value={{
        cancel: slot === null ? { label: text.cancel, onCancel } : null,
        fault: rowFault,
        back: null,
      }}
    >
      <ComposerBridgeProvider value={frameBridge}>
        <ScreenDecision value={activeDecision}>
          <div className={styles.screen} inert={busy}>
            {actionOnly ? null : view}
            {decision !== undefined &&
            offer !== undefined &&
            (actionOnly || promptBoxSize === "sm") ? (
              <ScreenActions />
            ) : null}
          </div>
        </ScreenDecision>
      </ComposerBridgeProvider>
    </ScreenRow>
  );
}

function resolveScreenOffer<In, Out, Prepared>(args: {
  settled: boolean;
  screen: Surface<In, Out, Prepared, ViewResources>;
  decision: DeclaredDecision<Type<Out>["infer"]> | undefined;
  input: Type<In>["infer"] | undefined;
  prepared: Prepared | undefined;
  resources: ViewResources | undefined;
  draft: Partial<Type<Out>["infer"]>;
}): Offer<Type<Out>["infer"]> | undefined {
  if (
    args.settled ||
    args.input === undefined ||
    args.prepared === undefined ||
    args.decision === undefined ||
    args.resources === undefined
  )
    return undefined;
  return surfacePlacement(args.screen).promptBox?.decision?.offer({
    input: args.input,
    data: args.prepared,
    resources: args.resources,
    draft: args.draft,
  });
}

function useScreenHostState<In, Out, Prepared>(
  config: ScreenHostConfig<In, Out, Prepared>,
  props: ScreenHostProps,
) {
  const { questionId, input, output, projectValues, disabled, onAnswer, host } =
    props;
  const { handle, screen, pluginHandle, reads, usesDesign, readDraft } = config;
  const outcome = useQuestionOutcome(questionId);
  const settled = output !== undefined;
  const unsentKey = settled
    ? `unsent:screen:${questionId}`
    : unsentScreenKeyFor(host.project, handle, usesDesign, host.design);
  const answering = useAnswer(unsentKey, readDraft, onAnswer);
  const { shown, unreadable } = useScreenProject(
    handle,
    questionId,
    reads,
    projectValues,
    settled,
  );
  const screenAction = useScreenAction(pluginHandle, host.act, settled);
  const sending = answering.sending || outcome?.kind === "sending";
  const busy = sending || screenAction.acting || disabled;
  const answerFault =
    outcome !== undefined && "fault" in outcome ? outcome.fault : undefined;
  const fault = screenAction.fault ?? answerFault;
  const rowFault = useSendState(settled, sending, fault);
  const { validate: _asks, ...unasked } = screen;
  const checked =
    shown === undefined
      ? undefined
      : validateInput(handle, settled ? unasked : screen, input, shown);
  const valid = checked?.ok === true ? checked : undefined;
  const prepared =
    screen.fromProject === undefined
      ? valid?.prepared
      : (host.asked(questionId) as Prepared | undefined);
  const resources = resourcesOf(host, host.earlierAnswer);
  const draft = answering.draft ?? {};
  const offer = resolveScreenOffer({
    settled,
    screen,
    decision: config.decision,
    input: valid?.input,
    prepared,
    resources,
    draft,
  });
  const answerWith = (chosen: Type<Out>["infer"]) => {
    const result = validateOutput(handle, screen, chosen);
    if (!result.ok) throw new Error(result.text);
    return answering.send(QuestionAnswer.assert({ output: result.output }));
  };
  usePromptSendBack(settled, config.decision, offer, answerWith);

  return {
    settled,
    answering,
    shown,
    unreadable,
    screenAction,
    busy,
    fault,
    rowFault,
    checked,
    prepared,
    resources,
    draft,
    offer,
    answerWith,
  };
}

function mergeDraftChange<Out>(
  current: Partial<Type<Out>["infer"]> | undefined,
  change:
    | Partial<Type<Out>["infer"]>
    | ((cur: Partial<Type<Out>["infer"]>) => Partial<Type<Out>["infer"]>),
): Partial<Type<Out>["infer"]> {
  const base = current ?? {};
  return Object.assign(
    {},
    base,
    typeof change === "function" ? change(base) : change,
  );
}

function screenFallback(
  unreadable: boolean,
  loading: boolean,
  invalid: boolean,
  missingPrepared: boolean,
  hasFromProject: boolean,
): ReactNode | undefined {
  if (unreadable || invalid)
    return <InlineNote>{text.screenUnavailable}</InlineNote>;
  if (loading) return <ScreenLoading />;
  if (missingPrepared)
    return hasFromProject ? (
      <ScreenLoading />
    ) : (
      <InlineNote>{text.screenUnavailable}</InlineNote>
    );
  return undefined;
}

function renderHostFrame<Out>(args: {
  settled: boolean;
  sending: boolean;
  busy: boolean;
  rowFault: ReactNode;
  decision: DeclaredDecision<Out> | undefined;
  offer: Offer<Out> | undefined;
  drafted: boolean;
  promptBoxSize: "sm" | "md" | undefined;
  onCancel: () => void;
  onAccept: (chosen: Out) => void;
  view: ReactNode;
}) {
  if (args.settled)
    return (
      <SettledFrame
        title={text.screenAnswered}
        untitled
        ended="answered"
        focus={args.sending}
      >
        {args.view}
      </SettledFrame>
    );
  return (
    <OpenScreenFrame
      busy={args.busy}
      rowFault={args.rowFault}
      decision={args.decision}
      offer={args.offer}
      drafted={args.drafted}
      promptBoxSize={args.promptBoxSize}
      onCancel={args.onCancel}
      onAccept={args.onAccept}
      view={args.view}
    />
  );
}

function settledSaysLabel<In, Out, Prepared>(
  screen: Surface<In, Out, Prepared, ViewResources>,
  rawInput: unknown,
): string | undefined {
  const label = screen.describe.says?.label;
  if (label === undefined) return undefined;
  const parsed = screen.input(rawInput);
  return parsed instanceof type.errors ? undefined : label(parsed);
}

export function ScreenHostContent<In, Out, Prepared>({
  config,
  props,
}: {
  config: ScreenHostConfig<In, Out, Prepared>;
  props: ScreenHostProps;
}) {
  const {
    handle,
    screen,
    view: View,
    supplied,
    decision,
    promptBoxSize,
  } = config;
  const state = useScreenHostState(config, props);
  const answered =
    props.output === undefined
      ? undefined
      : validateOutput(handle, screen, props.output);
  if (state.settled) {
    if (answered?.ok === false)
      return <InlineNote>{text.screenUnavailable}</InlineNote>;
    if (answered?.ok === true) {
      const chosen = screen.describe.says?.chose?.(answered.output);
      const asked = settledSaysLabel(screen, props.input);
      if (chosen !== undefined) {
        return (
          <SettledFrame
            title={text.screenAnswered}
            untitled
            ended="answered"
            focus={state.answering.sending}
          >
            {asked !== undefined && asked !== "" ? (
              <ScreenSettled asked={asked} answer={chosen} />
            ) : (
              <ScreenSettledLine>{chosen}</ScreenSettledLine>
            )}
          </SettledFrame>
        );
      }
      if (state.prepared === undefined || state.resources === undefined) {
        return (
          <SettledFrame
            title={text.screenAnswered}
            untitled
            ended="answered"
            focus={state.answering.sending}
          >
            <ScreenSettledLine>
              {asked !== undefined && asked !== ""
                ? asked
                : text.screenAnswered}
            </ScreenSettledLine>
          </SettledFrame>
        );
      }
    }
  }
  const loading =
    state.shown === undefined ||
    state.checked === undefined ||
    state.resources === undefined;
  const invalid =
    (state.checked !== undefined && !state.checked.ok) ||
    answered?.ok === false;
  const fallback = screenFallback(
    state.unreadable,
    loading,
    invalid,
    state.prepared === undefined,
    screen.fromProject !== undefined,
  );
  if (
    fallback !== undefined ||
    state.shown === undefined ||
    state.checked === undefined ||
    !state.checked.ok ||
    answered?.ok === false ||
    state.resources === undefined ||
    state.prepared === undefined
  )
    return fallback ?? <ScreenLoading />;

  const submit = async (chosen: Type<Out>["infer"]) => {
    state.screenAction.reset();
    return state.answerWith(chosen);
  };
  const view = (
    <View
      prepared={{
        input: state.checked.input,
        data: state.prepared,
        project: state.shown,
        facts: projectFacts,
        resources: state.resources,
      }}
      draft={state.draft}
      setDraft={(change) =>
        state.answering.change((cur) => mergeDraftChange<Out>(cur, change))
      }
      submit={submit}
      submitting={state.busy}
      answer={answered?.output}
      place="card"
      fault={state.fault}
      act={state.screenAction.run}
      openDocument={
        supplied.includes("documents") ? props.host.documents.open : undefined
      }
    />
  );
  return renderHostFrame({
    settled: state.settled,
    sending: state.answering.sending,
    busy: state.busy,
    rowFault: state.rowFault,
    decision,
    offer: state.offer,
    drafted: props.host.reply.drafted,
    promptBoxSize,
    onCancel: () => void state.answering.send({ reply: text.cancelReply }),
    onAccept: (chosen) => void submit(chosen),
    view,
  });
}
