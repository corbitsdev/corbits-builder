import type { ReactNode } from "react";
import { DictationStatusLine, MicButton } from "@corbits/react-ui";
import { useDictation } from "./dictation.model.ts";
import styles from "./dictation.module.css";

/** A composer with a microphone: `children` places the control in the composer's toolbar. */
export function Dictated({
  onValueChange,
  disabled = false,
  children,
}: {
  onValueChange: (value: string) => void;
  /** The box is busy; dictation into it would be lost. */
  disabled?: boolean;
  children: (control: ReactNode, stop: () => void) => ReactNode;
}) {
  const { supported, wrapper, listening, levels, refusal, stop, onToggle } =
    useDictation({ onValueChange, disabled });

  if (!supported) return <>{children(null, stop)}</>;
  const state = listening ? "listening" : "idle";
  return (
    <div
      ref={wrapper}
      className={styles.dictated}
      onBeforeInputCapture={stop}
      onPasteCapture={stop}
      onCutCapture={stop}
      onSubmitCapture={stop}
    >
      {children(
        <MicButton
          className={styles.dictate ?? ""}
          state={state}
          disabled={disabled}
          onToggle={onToggle}
        />,
        stop,
      )}
      <DictationStatusLine
        className={styles.state ?? ""}
        state={refusal ? "denied" : state}
        levels={levels}
        {...(refusal ? { errorMessage: refusal } : {})}
      />
    </div>
  );
}
