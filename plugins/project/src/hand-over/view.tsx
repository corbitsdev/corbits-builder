import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
/**
 * What handing approvals to Builder means, with one button to hand them over and one to keep being
 * asked; while they are handed over, the offer to be asked again. Settles to one line once answered.
 */
import { Button } from "@corbits/react-ui";

import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import {
  ScreenCard,
  ScreenLead,
  ScreenSettled,
} from "@corbits-builder/plugin-ui/screen-card";
import { text } from "./definition.ts";
import type { Input, Output } from "./schema.ts";

type Decides = (typeof Output.infer)["decides"];
type Props = ScreenViewProps<
  typeof Input.infer,
  typeof Output.infer,
  typeof Input.infer
>;

export function HandOver({ prepared: { input }, submit, answer }: Props) {
  if (answer !== undefined)
    return (
      <ScreenSettled asked={text.title} answer={text.settled(answer.decides)} />
    );
  const asking = input.decides === "person";
  // The way the person is offered first, then staying as they are.
  const choices: readonly { label: string; decides: Decides }[] = asking
    ? [
        { label: text.goAhead, decides: "builder" },
        { label: text.keepAsking, decides: "person" },
      ]
    : [
        { label: text.askAgain, decides: "person" },
        { label: text.keepGoing, decides: "builder" },
      ];
  return (
    <ScreenCard
      title={text.title}
      actions={
        <ScreenActions note={text.orWrite}>
          {choices.map(({ label, decides }, index) => (
            <Button
              key={decides}
              type="button"
              size="sm"
              variant={index === 0 ? "primary" : "outline"}
              onClick={() => void submit({ decides })}
            >
              {label}
            </Button>
          ))}
        </ScreenActions>
      }
    >
      <ScreenLead help={asking ? text.handOverHelp : text.handedOverHelp}>
        {asking ? text.handOver : text.handedOver}
      </ScreenLead>
    </ScreenCard>
  );
}

export default HandOver;
