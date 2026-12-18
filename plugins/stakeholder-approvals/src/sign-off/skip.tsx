import { Button } from "@corbits/react-ui";
import { text } from "../text.ts";
import type { Output } from "./schema.ts";

export type SignOffAnswer = typeof Output.infer;
export const SKIPPED: SignOffAnswer = { chose: "skip" };

export function SkipButton({
  label = text.signOff.skip,
  disabled,
  onSkip,
}: {
  label?: string;
  disabled: boolean;
  onSkip: () => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={disabled}
      onClick={onSkip}
    >
      {label}
    </Button>
  );
}
