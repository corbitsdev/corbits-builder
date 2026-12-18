import { useState, type ComponentProps } from "react";
import { Button, Input } from "@corbits/react-ui";
import { Eye, EyeOff } from "lucide-react";
import styles from "./password-input.module.css";

export type PasswordInputProps = Omit<ComponentProps<typeof Input>, "type"> & {
  showLabel?: string;
  hideLabel?: string;
};

export function PasswordInput({
  id,
  className,
  disabled,
  showLabel = "Show password",
  hideLabel = "Hide password",
  ...props
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className={styles.root} data-slot="password-input">
      <Input
        {...props}
        id={id}
        type={visible ? "text" : "password"}
        disabled={disabled}
        className={className ? `${styles.input} ${className}` : styles.input}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={styles.toggle}
        aria-label={visible ? hideLabel : showLabel}
        aria-pressed={visible}
        aria-controls={id}
        disabled={disabled}
        onClick={() => setVisible((prev) => !prev)}
      >
        {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </Button>
    </div>
  );
}
