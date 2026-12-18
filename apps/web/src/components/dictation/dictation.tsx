import type { ReactNode } from "react";
import { MicButton } from "@corbits/react-ui";
import { useDictation } from "./dictation.model.ts";
import styles from "./dictation.module.css";

export type DictationControls = {
  mic: ReactNode;
  stop: () => void;
  submit: () => void;
  /** True while audio capture is active or finalizing for submit. */
  active: boolean;
  /** True while a submit is waiting for finalization to finish. */
  submitting: boolean;
};

/** A composer with a microphone: `children` places the control in the composer's toolbar. */
export function Dictated({
  onValueChange,
  onSubmit,
  disabled = false,
  children,
}: {
  onValueChange: (value: string) => void;
  onSubmit?: () => void;
  /** The box is busy; dictation into it would be lost. */
  disabled?: boolean;
  children: (controls: DictationControls) => ReactNode;
}) {
  const {
    supported,
    wrapper,
    state,
    finalizing,
    submitting,
    active,
    stop,
    submit,
    onToggle,
  } = useDictation({
    onValueChange,
    onSubmit,
    disabled,
  });

  if (!supported) {
    return (
      <>
        {children({
          mic: null,
          stop,
          submit,
          active: false,
          submitting: false,
        })}
      </>
    );
  }
  return (
    <div
      ref={wrapper}
      className={styles.dictated}
      onBeforeInputCapture={stop}
      onPasteCapture={stop}
      onCutCapture={stop}
    >
      {children({
        mic: (
          <MicButton
            className={styles.dictate ?? ""}
            state={state}
            disabled={disabled || finalizing || submitting}
            onToggle={onToggle}
          />
        ),
        stop,
        submit,
        active,
        submitting,
      })}
    </div>
  );
}
