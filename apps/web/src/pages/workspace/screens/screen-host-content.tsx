import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import {
  createContext,
  useContext,
  useMemo,
  type ComponentType,
  type ReactNode,
} from "react";
import { type, type Type } from "arktype";
import {
  validateInput,
  validateOutput,
  type Decision,
  type Offer,
  type Surface,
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
  resourcesOf,
  unsentScreenKeyFor,
  useScreenAction,
  useScreenProject,
  useSendState,
  type DeclaredDecision,
  type ScreenHostProps,
  type ViewResources,
} from "./screen-host-helpers.tsx";
import styles from "./screen-question.module.css";

export type ScreenHostConfig<In, Out, Prepared> = {
  handle: string;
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
  usesDesign: boolean;
  readDraft: ReturnType<typeof draftOf<Out>>;
  decision:
    | Decision<Type<In>["infer"], Type<Out>["infer"], Prepared, ViewResources>
    | undefined;
  promptBoxSize: "sm" | "md" | undefined;
};

/**
 * The room already shows what the screen waiting in the box is about, such as the document it asks
 * to approve, so the box holds only the screen's decision.
 */
export const ActionOnly = createContext(false);

const text = wording.questions;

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
  decision: DeclaredDecision | undefined;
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
  const activeDecision =
    decision === undefined
      ? null
      : decisionControls(decision, offer, {
          drafted,
          accept: onAccept,
        });
  const held = (place: ((buttons: ReactNode) => ReactNode) | null) =>
    place === null
      ? null
      : (buttons: ReactNode) => {
          if (buttons === null || buttons === undefined || buttons === false)
            return null;
          return place(
            <div className={styles.screen} inert={busy}>
              {buttons}
            </div>,
          );
        };
  const heldSlot = held(slot);
  const heldAction = held(action);
  const heldPanel = held(bridge?.renderPanel ?? null);
  const frameBridge = useMemo<ComposerBridge>(
    () => ({
      renderActions: heldSlot,
      renderPrimaryAction: heldAction,
      renderPanel: heldPanel,
      setPlaceholder: bridge?.setPlaceholder ?? null,
      setOffer: bridge?.setOffer ?? null,
      setAsk: bridge?.setAsk ?? null,
      setTokens: bridge?.setTokens ?? null,
      setComments: bridge?.setComments ?? null,
    }),
    [heldSlot, heldAction, heldPanel, bridge],
  );
  return (
    <ScreenRow
      value={{
        cancel: slot === null ? { label: text.cancel, onCancel } : null,
        fault: rowFault,
      }}
    >
      <ComposerBridgeProvider value={frameBridge}>
        <ScreenDecision value={activeDecision}>
          <div className={styles.screen} inert={busy}>
            {actionOnly ? (
              decision !== undefined ? (
                <div hidden inert>
                  {view}
                </div>
              ) : null
            ) : (
              view
            )}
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
  // A screen with `sees` told its agent what the call shows, so the call was judged then. Judged
  // again here, one opened before the rules changed would never reach the person.
  const judged = settled || screen.sees !== undefined;
  const checked =
    shown === undefined
      ? undefined
      : validateInput(handle, judged ? unasked : screen, input, shown);
  const valid = checked?.ok === true ? checked : undefined;
  const prepared =
    screen.fromProject === undefined
      ? valid?.prepared
      : (host.asked(questionId) as Prepared | undefined);
  const resources = resourcesOf(host, host.earlierAnswer);
  const draft = answering.draft ?? {};
  const offer =
    !settled &&
    valid !== undefined &&
    prepared !== undefined &&
    resources !== undefined
      ? config.decision?.offer({
          input: valid.input,
          data: prepared,
          resources,
          draft,
        })
      : undefined;
  const answerWith = (chosen: Type<Out>["infer"]) => {
    const result = validateOutput(handle, screen, chosen);
    if (!result.ok) throw new Error(result.text);
    return answering.send(QuestionAnswer.assert({ output: result.output }));
  };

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

export function ScreenHostContent<In, Out, Prepared>({
  config,
  props,
}: {
  config: ScreenHostConfig<In, Out, Prepared>;
  props: ScreenHostProps;
}) {
  const { handle, screen, view: View, decision, promptBoxSize } = config;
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
      const label = screen.describe.says?.label;
      const parsedInput =
        label === undefined ? undefined : screen.input(props.input);
      const asked =
        parsedInput === undefined || parsedInput instanceof type.errors
          ? undefined
          : label?.(parsedInput);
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
  if (state.unreadable || answered?.ok === false || state.checked?.ok === false)
    return <InlineNote>{text.screenUnavailable}</InlineNote>;
  if (
    state.shown === undefined ||
    state.checked === undefined ||
    state.resources === undefined
  )
    return <ScreenLoading />;
  if (state.prepared === undefined)
    return screen.fromProject !== undefined ? (
      <ScreenLoading />
    ) : (
      <InlineNote>{text.screenUnavailable}</InlineNote>
    );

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
        resources: state.resources,
      }}
      draft={state.draft}
      setDraft={(change) =>
        state.answering.change((cur) => {
          const base = cur ?? {};
          return {
            ...base,
            ...(typeof change === "function" ? change(base) : change),
          };
        })
      }
      submit={submit}
      submitting={state.busy}
      answer={answered?.output}
      fault={state.fault}
      act={state.screenAction.run}
    />
  );
  if (state.settled) {
    return (
      <SettledFrame
        title={text.screenAnswered}
        untitled
        ended="answered"
        focus={state.answering.sending}
      >
        {view}
      </SettledFrame>
    );
  }
  return (
    <OpenScreenFrame
      busy={state.busy}
      rowFault={state.rowFault}
      decision={decision}
      offer={state.offer}
      drafted={props.host.reply.drafted}
      promptBoxSize={promptBoxSize}
      onCancel={() =>
        void state.answering.send({ reply: text.cancelReply }, { cancel: true })
      }
      onAccept={(chosen) => void submit(chosen)}
      view={view}
    />
  );
}
