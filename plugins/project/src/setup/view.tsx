import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
/**
 * What the person must set up outside Builder, as one card in the conversation: a checklist they
 * tick as they go, with where each step's value goes, and Done once every step is ticked. It never
 * takes a value. Settles to one line once answered.
 */
import { useId } from "react";
import { Button, Checkbox } from "@corbits/react-ui";

import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import {
  ScreenCard,
  ScreenGroup,
  ScreenHelp,
  ScreenSettled,
  ScreenTag,
} from "@corbits-builder/plugin-ui/screen-card";
import { text } from "./definition.ts";
import type { Input, Output, Step } from "./schema.ts";
import styles from "./view.module.css";

type Props = ScreenViewProps<
  typeof Input.infer,
  typeof Output.infer,
  typeof Input.infer
>;

// Steps by their number in the order given, from 1.
const numbers = (steps: readonly Step[]) =>
  steps.map((_step, index) => index + 1);

export function Setup({
  prepared: { input },
  draft,
  setDraft,
  submit,
  answer,
}: Props) {
  const all = numbers(input.steps);
  if (answer !== undefined) {
    const needsDeployment = answer.left.filter(
      (number) => input.steps[number - 1]?.needsDeployment === true,
    ).length;
    return (
      <ScreenSettled
        asked={input.title}
        answer={text.settled(
          answer.done.length,
          all.length,
          needsDeployment,
          answer.left.length - needsDeployment,
        )}
      />
    );
  }
  const ticked = draft.done ?? [];
  const tick = (number: number, checked: boolean) =>
    setDraft({
      done: checked
        ? [...ticked, number].sort((a, b) => a - b)
        : ticked.filter((each) => each !== number),
    });
  const finished = all.every((number) => ticked.includes(number));
  return (
    <ScreenCard
      title={input.title}
      hint={finished ? undefined : text.tickEach}
      actions={
        <ScreenActions>
          <Button
            type="button"
            size="sm"
            disabled={!finished}
            onClick={() => void submit({ done: all, left: [] })}
          >
            {text.done}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              void submit({
                done: ticked,
                left: all.filter((number) => !ticked.includes(number)),
              })
            }
          >
            {text.later}
          </Button>
        </ScreenActions>
      }
    >
      <ScreenGroup>
        <ol className={styles.steps} data-slot="setup">
          {input.steps.map((step, index) => (
            <SetupStep
              // The steps are fixed once asked, so their place is their identity.
              key={index}
              step={step}
              checked={ticked.includes(index + 1)}
              onCheckedChange={(checked) => tick(index + 1, checked)}
            />
          ))}
        </ol>
        <ScreenHelp>{text.noSecrets}</ScreenHelp>
      </ScreenGroup>
    </ScreenCard>
  );
}

function SetupStep({
  step,
  checked,
  onCheckedChange,
}: {
  step: Step;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <li className={styles.step}>
      <Checkbox id={id} checked={checked} onCheckedChange={onCheckedChange} />
      <div className={styles.body}>
        {/* The tag follows the words on their line, and drops below only when it does not fit. */}
        <div className={styles.head}>
          <label htmlFor={id} className={styles.instruction}>
            {step.instruction}
          </label>
          {step.needsDeployment === true ? (
            <ScreenTag>{text.needsDeployment}</ScreenTag>
          ) : null}
        </div>
        {step.detail === undefined ? null : (
          <p className={styles.detail}>{step.detail}</p>
        )}
        {step.setting === undefined ? null : (
          <p className={styles.detail}>
            {text.settingBefore}
            <code className={styles.setting}>{step.setting}</code>
            {text.settingAfter}
          </p>
        )}
        {step.link === undefined ? null : (
          <a
            className={styles.link}
            href={step.link}
            target="_blank"
            rel="noopener noreferrer"
          >
            {text.open(step.link)}
          </a>
        )}
      </div>
    </li>
  );
}

export default Setup;
