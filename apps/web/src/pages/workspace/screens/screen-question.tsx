import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import { Suspense, useState, type ComponentType } from "react";
import type { Type } from "arktype";
import type {
  Decision,
  Surface,
  SurfaceActionBuilder,
} from "@corbits-builder/plugin";
import { SettledFrame } from "@corbits-builder/plugin-ui/screen-card";
import { wording } from "../../../config.ts";
import { SettledReply } from "./questions-card.tsx";
import {
  SUPPLIED,
  ScreenLoading,
  draftOf,
  resourcesOf,
  useScreenAction,
  type HostSupplies,
  type ListedHostProps,
  type ProjectValuesStore,
  type ScreenHostProps,
  type ScreenQuestionProps,
  type ViewResources,
} from "./screen-host-helpers.tsx";
import {
  ActionOnly,
  ScreenHostContent,
  type ScreenHostConfig,
} from "./screen-host-content.tsx";

export {
  ActionOnly,
  type HostSupplies,
  type ListedHostProps,
  type ProjectValuesStore,
  type ScreenHostProps,
  type ScreenQuestionProps,
  type ViewResources,
};

const text = wording.questions;

/** One plugin's screen action, by its name such as "designer choose", typed end to end, behind props every screen shares. */
export function screenHost<In, Out, Prepared>(
  handle: string,
  builder: SurfaceActionBuilder,
  plugin: {
    screen: Surface<In, Out, Prepared, ViewResources>;
    view: ComponentType<
      ScreenViewProps<
        Type<In>["infer"],
        Type<Out>["infer"],
        Prepared,
        ViewResources
      >
    >;
  },
  pluginHandle: string | undefined,
  placement: {
    promptBox: {
      size: "sm" | "md";
      decision?: Decision<
        Type<In>["infer"],
        Type<Out>["infer"],
        Prepared,
        ViewResources
      >;
    } | null;
  },
): ComponentType<ScreenHostProps> {
  const { screen, view } = plugin;
  const readDraft = draftOf(screen.output);
  const { reads = [], host: supplied = [] } = builder;
  const { promptBox } = placement;
  const unsupported = supplied.find((name) => !SUPPLIED.has(name));
  if (unsupported !== undefined)
    throw new Error(
      `${handle} asks for ${unsupported}, which this interface does not supply.`,
    );

  const config: ScreenHostConfig<In, Out, Prepared> = {
    handle,
    screen,
    view,
    pluginHandle,
    reads,
    usesDesign: supplied.includes("design"),
    readDraft,
    decision: promptBox?.decision,
    promptBoxSize: promptBox?.size,
  };

  return function ScreenHost(props) {
    return (
      <Suspense fallback={<ScreenLoading />}>
        <ScreenHostContent config={config} props={props} />
      </Suspense>
    );
  };
}

export type ScreenView = ComponentType<
  ScreenViewProps<unknown, unknown, unknown, ViewResources>
>;

export function listedHost(
  name: string,
  plugin: string,
  View: ScreenView,
): ComponentType<ListedHostProps> {
  return function ListedHost({ state, act, host }) {
    const screenAction = useScreenAction(plugin, act);
    const [draft, setDraft] = useState({});
    const resources = resourcesOf(host, undefined);
    if (resources === undefined) return <ScreenLoading />;
    return (
      <View
        prepared={{
          input: {},
          data: state,
          project: {},
          resources,
        }}
        draft={draft}
        setDraft={(change) =>
          setDraft((current) =>
            typeof change === "function" ? change(current) : change,
          )
        }
        submit={async () => {
          throw new Error(`${name} answers no question.`);
        }}
        submitting={screenAction.acting}
        answer={undefined}
        fault={screenAction.fault}
        act={screenAction.run}
      />
    );
  };
}

/** The screen, or a plain notice when it has no view or no project to read. */
export function ScreenQuestion({
  questionId,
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
      questionId={questionId}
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
