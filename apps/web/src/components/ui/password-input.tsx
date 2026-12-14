import { useState, type ComponentProps } from "react";
import { Button, Input } from "@corbits/react-ui";
import { clsx } from "clsx";
import { Eye, EyeOff } from "lucide-react";
import styles from "./password-input.module.css";

export type PasswordInputProps = Omit<ComponentProps<typeof Input>, "type">;

export function PasswordInput({
  className,
  disabled,
  ...props
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className={styles.root} data-slot="password-input">
      <Input
        {...props}
        type={visible ? "text" : "password"}
        disabled={disabled}
        className={clsx(styles.input, className)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={styles.toggle}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        disabled={disabled}
        onClick={() => setVisible((prev) => !prev)}
      >
        {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </Button>
    </div>
  );
}
