import { Component, type ComponentType, type ReactNode } from "react";
import type { ShownScreen } from "@corbits-builder/schemas/project";
import {
  ScreenQuestion,
  type ListedHostProps,
  type ScreenQuestionProps,
} from "./screen-question.tsx";

export type PluginTab = {
  value: string;
  label: string;
  pane: Extract<SpaceScreenProps, { kind: "plugin" }>;
  entries: ShownScreen["entries"];
  dockableInRail?: boolean | undefined;
};

/** One plugin's screen that fails to draw shows nothing, and the room around it carries on. */
class Contained extends Component<
  { name: string; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export type SpaceScreenProps =
  | { kind: "question"; question: ScreenQuestionProps }
  | {
      kind: "plugin";
      name: string;
      Listed: ComponentType<ListedHostProps>;
      listed: ListedHostProps;
    };

export function SpaceScreen(props: SpaceScreenProps) {
  if (props.kind === "question") return <ScreenQuestion {...props.question} />;
  const { name, Listed, listed } = props;
  return (
    <Contained key={name} name={name}>
      <Listed {...listed} />
    </Contained>
  );
}
