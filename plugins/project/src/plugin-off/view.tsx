import type { HeldBackInput } from "@corbits-builder/plugin";
import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import {
  ScreenCard,
  ScreenSettled,
} from "@corbits-builder/plugin-ui/screen-card";
import { Button } from "@corbits/react-ui";
import pluginOff, { text } from "./definition.ts";
import type { Output } from "./schema.ts";
import styles from "./view.module.css";

type Props = ScreenViewProps<
  HeldBackInput,
  typeof Output.infer,
  ReturnType<NonNullable<typeof pluginOff.fromProject>>
>;

export function PluginOff({
  prepared: { data, input },
  submit,
  submitting,
  answer,
}: Props) {
  const heading = text.title(input.title);
  if (data.title === undefined) {
    if (answer !== undefined)
      return <ScreenSettled asked={heading} answer={text.skipped} />;
    return (
      <ScreenCard title={heading}>
        <div data-slot="plugin-off">
          <p className={styles.line}>{text.gone}</p>
        </div>
      </ScreenCard>
    );
  }
  if (answer !== undefined)
    return (
      <ScreenSettled asked={heading} answer={text.skippedStep(data.title)} />
    );
  return (
    <ScreenCard
      title={heading}
      actions={
        <ScreenActions declines>
          <Button
            type="button"
            size="sm"
            disabled={submitting}
            onClick={() => void submit({ chose: "skip" })}
          >
            {text.skip}
          </Button>
        </ScreenActions>
      }
    >
      <div data-slot="plugin-off">
        <p className={styles.line}>
          {text.next} <span className={styles.step}>{data.title}</span>
        </p>
      </div>
    </ScreenCard>
  );
}

export default PluginOff;
