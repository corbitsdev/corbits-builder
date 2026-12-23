import { useState, type ComponentProps, type ReactNode } from "react";
import { Button as UiButton, Input } from "@corbits/react-ui";
import {
  Menu,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@corbits/react-ui/ui/menu";
import { Ellipsis } from "lucide-react";
import {
  DangerMenuItem,
  MenuPanel,
  MenuTooltip,
  QuietSelect,
} from "../../components/primitives.tsx";
import styles from "./settings-row.module.css";

/** A row's left column: its name in bold, then its hint, or one line per hint in a list. */
function SettingsRowKey({
  label,
  aside,
  hint,
  htmlFor,
}: {
  label?: ReactNode;
  aside?: ReactNode;
  hint?: ReactNode;
  htmlFor?: string | undefined;
}) {
  let hints: readonly ReactNode[] = [hint];
  if (Array.isArray(hint)) hints = hint;
  let name: ReactNode = null;
  if (label !== undefined) name = <span className={styles.label}>{label}</span>;
  if (label !== undefined && htmlFor !== undefined)
    name = <label htmlFor={htmlFor}>{name}</label>;
  if (aside !== undefined)
    name = (
      <span className={styles.name}>
        {name}
        <span className={styles.aside}>{aside}</span>
      </span>
    );
  return (
    <div className={styles.key} data-slot="settings-row-key">
      {name}
      {hints.map(
        (line, index) =>
          line !== undefined &&
          line !== null &&
          line !== "" && (
            <span key={index} className={styles.hint}>
              {line}
            </span>
          ),
      )}
    </div>
  );
}

/** A row's right column, when it holds more than a single control. */
export function SettingsRowValue({
  face = "mono",
  children,
}: {
  /** The interface's own face suits a value among rows of plain selects. */
  face?: "mono" | "interface";
  children: ReactNode;
}) {
  return (
    <span
      className={styles.value}
      data-slot="settings-row-value"
      data-face={face}
    >
      {children}
    </span>
  );
}

/**
 * One setting: its name and hint on the left, its control on the right. A row without a label
 * or hint is a bare action row. Code finds a row by its `data-slot`.
 */
export function SettingsRow({
  id,
  label,
  aside,
  hint,
  htmlFor,
  children,
}: {
  id?: string;
  label?: ReactNode;
  /** A muted note beside the label, such as where the setting is kept. */
  aside?: ReactNode;
  /** Muted lines under the label; a list puts each on its own line. */
  hint?: ReactNode;
  /** The control the label names, when the row holds one. */
  htmlFor?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <div id={id} className={styles.row} data-slot="settings-row">
      {(label !== undefined || hint !== undefined) && (
        <SettingsRowKey
          label={label}
          aside={aside}
          hint={hint}
          htmlFor={htmlFor}
        />
      )}
      {children}
    </div>
  );
}

/** A setting with one of a few values, picked in the row's quiet select. */
export function SettingsSelectRow<T extends string>({
  id,
  name,
  label = name,
  hint,
  values,
  options,
  value,
  disabled,
  onChange,
}: {
  id: string;
  /** The setting's name, for a screen reader. */
  name: string;
  /** The name as the row shows it, when it holds more than the words. */
  label?: ReactNode;
  hint?: ReactNode;
  values: readonly T[];
  /** Each value's name in the select. */
  options: Readonly<Record<T, string>>;
  value: T;
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <SettingsRow label={label} hint={hint} htmlFor={id}>
      <QuietSelect
        id={id}
        aria-label={name}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const next = values.find((entry) => entry === event.target.value);
          if (next !== undefined) onChange(next);
        }}
      >
        {values.map((entry) => (
          <option key={entry} value={entry}>
            {options[entry]}
          </option>
        ))}
      </QuietSelect>
    </SettingsRow>
  );
}

/**
 * The text field of a Settings row: the library's field at the row's small control height, so it
 * lines up with the small buttons beside it; `token` is the narrow one a model's columns use.
 */
export function SettingsInput({
  size,
  ...props
}: Omit<ComponentProps<typeof Input>, "className" | "size"> & {
  size?: "token";
}) {
  return <Input {...props} className={styles.input} data-size={size} />;
}

/** A row's icon-only action, such as its options menu: the small button, square and ghosted. */
export function SettingsIconButton(
  props: Omit<
    ComponentProps<typeof UiButton>,
    "variant" | "size" | "className"
  > & { "aria-label": string },
) {
  return (
    <UiButton
      {...props}
      variant="ghost"
      size="sm"
      className={styles.iconAction}
    />
  );
}

/**
 * A row's options menu: edit it, if it can be edited, or a destructive action that takes a second
 * click to confirm.
 */
export function SettingsRowActions({
  label,
  editLabel,
  dangerLabel,
  confirmLabel,
  editable,
  busy,
  autoFocus,
  onEdit,
  onConfirm,
}: {
  /** Names the menu's button for a screen reader. */
  label: string;
  editLabel: string;
  dangerLabel: string;
  confirmLabel: string;
  editable: boolean;
  /** Its last action is on its way to the server; the items wait. */
  busy: boolean;
  autoFocus?: boolean;
  /** Absent when the row can never be edited, so the menu does not offer it. */
  onEdit?: (() => void) | undefined;
  onConfirm: () => void;
}) {
  // The destructive action takes two clicks, both in the menu, as archiving a project does.
  const [confirming, setConfirming] = useState(false);
  let danger = (
    <DangerMenuItem
      disabled={busy}
      onSelect={(event) => {
        event.preventDefault();
        setConfirming(true);
      }}
    >
      {dangerLabel}
    </DangerMenuItem>
  );
  if (confirming)
    danger = (
      <DangerMenuItem disabled={busy} onSelect={onConfirm}>
        {confirmLabel}
      </DangerMenuItem>
    );
  return (
    <Menu
      onOpenChange={(open) => {
        if (!open) setConfirming(false);
      }}
    >
      <MenuTrigger asChild>
        <MenuTooltip label={label}>
          <SettingsIconButton aria-label={label} autoFocus={autoFocus}>
            <Ellipsis aria-hidden="true" />
          </SettingsIconButton>
        </MenuTooltip>
      </MenuTrigger>
      <MenuPanel align="end">
        {onEdit !== undefined && (
          <>
            <MenuItem disabled={busy || !editable} onSelect={onEdit}>
              {editLabel}
            </MenuItem>
            <MenuSeparator />
          </>
        )}
        {danger}
      </MenuPanel>
    </Menu>
  );
}
