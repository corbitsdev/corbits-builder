/**
 * A plugin's screens shown of their own accord in the main pane, each a tab of the project view
 * opened from its entries, and the plugin space a question's screen opens in.
 */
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
  override componentDidCatch(error: unknown) {
    console.error(`${this.props.name} failed to draw.`, error);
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
