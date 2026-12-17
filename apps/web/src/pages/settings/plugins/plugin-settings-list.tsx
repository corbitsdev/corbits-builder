import { DialogFieldLabel } from "@corbits/react-ui/ui/dialog";
import { useRef, useState, type ReactNode } from "react";
import { wording } from "../../../config.ts";
import {
  Button,
  dataFlag,
  QuietButton,
  QuietState,
} from "../../../components/primitives.tsx";
import { SettingsInput } from "../settings-row.tsx";
import styles from "./plugin-settings.module.css";

const copy = wording.settings.plugins;

export type PluginListCell = {
  property: string;
  label: string;
  optional: boolean;
  text: string;
  problem: string | null;
};

export type PluginListRow = { id: string; cells: readonly PluginListCell[] };

const cellLabel = (cell: PluginListCell) =>
  cell.optional ? copy.optional(cell.label) : cell.label;

export const problemId = (id: string, problem: string | null) =>
  problem === null ? undefined : `${id}-problem`;

/** Commits its text on blur or Enter, and takes a newer saved text when one arrives. */
function TextBox({
  id,
  text,
  name,
  required,
  invalid = false,
  describedBy,
  autoFocus = false,
  onCommit,
}: {
  id: string;
  text: string;
  name?: string;
  required: boolean;
  invalid?: boolean;
  describedBy?: string | undefined;
  autoFocus?: boolean;
  onCommit: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? text;
  const commit = () => {
    onCommit(value);
    setDraft(null);
  };
  return (
    <SettingsInput
      id={id}
      value={value}
      aria-label={name}
      aria-required={required}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      autoFocus={autoFocus}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}

function SavedListRow({
  row,
  onOpen,
  buttonRef,
}: {
  row: PluginListRow;
  onOpen: () => void;
  buttonRef: (button: HTMLButtonElement | null) => void;
}) {
  return (
    <li className={styles.row}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.saved}
        onClick={onOpen}
      >
        {row.cells.map((cell) => (
          <span key={cell.property} className={styles.text}>
            <span className={styles.textLabel}>{cellLabel(cell)}</span>
            {cell.text}
          </span>
        ))}
      </button>
    </li>
  );
}

function EditingListRow({
  id,
  row,
  name,
  problem,
  autoFocusRow,
  onBlurRow,
  onCommitCell,
  onRemove,
}: {
  id: string;
  row: PluginListRow;
  name: string;
  problem: boolean;
  autoFocusRow: boolean;
  onBlurRow: () => void;
  onCommitCell: (property: string, text: string) => void;
  onRemove: () => void;
}) {
  return (
    <li
      className={styles.row}
      data-editing=""
      data-problem={dataFlag(problem)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onBlurRow();
      }}
    >
      <div className={styles.cells} role="group" aria-label={name}>
        {row.cells.map((cell, column) => {
          const box = `${id}-${row.id}-${cell.property}`;
          return (
            <div key={cell.property} className={styles.cell}>
              <DialogFieldLabel htmlFor={box}>
                {cellLabel(cell)}
              </DialogFieldLabel>
              <TextBox
                id={box}
                text={cell.text}
                name={cellLabel(cell)}
                required={!cell.optional}
                invalid={cell.problem !== null}
                describedBy={problemId(box, cell.problem)}
                autoFocus={column === 0 && autoFocusRow}
                onCommit={(text) => onCommitCell(cell.property, text)}
              />
              {cell.problem !== null && (
                <span id={`${box}-problem`} className={styles.problem}>
                  <QuietState tone="error" dot={false}>
                    {cell.problem}
                  </QuietState>
                </span>
              )}
            </div>
          );
        })}
      </div>
      <QuietButton aria-label={copy.removeRow(name)} onClick={onRemove}>
        {copy.remove}
      </QuietButton>
    </li>
  );
}

export type ListControlProps = {
  id: string;
  plugin: string;
  fieldKey: string;
  fieldLabel: string;
  fieldProblem: string | null;
  rows: readonly PluginListRow[];
  headerRow: (addButton: ReactNode) => ReactNode;
  onRowText: (
    plugin: string,
    key: string,
    row: string,
    property: string,
    text: string,
  ) => void;
  onAddRow: (plugin: string, key: string) => string;
  onRemoveRow: (plugin: string, key: string, row: string) => void;
};

export function ListControl(props: ListControlProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const opens = useRef(new Map<string, HTMLButtonElement>());
  const remove = (index: number, row: PluginListRow) => {
    const next = props.rows[index + 1];
    props.onRemoveRow(props.plugin, props.fieldKey, row.id);
    setEditing(null);
    const open = next && opens.current.get(next.id);
    if (open) open.focus();
    else add.current?.focus();
  };
  const [first] = props.rows;
  return (
    <>
      {props.headerRow(
        <Button
          ref={add}
          variant="outline"
          size="sm"
          aria-label={copy.addTo(props.fieldLabel)}
          onClick={() =>
            setEditing(props.onAddRow(props.plugin, props.fieldKey))
          }
        >
          {copy.add}
        </Button>,
      )}
      <div className={styles.list} data-slot="plugin-list">
        {first !== undefined && (
          <div className={styles.columns} aria-hidden="true">
            {first.cells.map((cell) => (
              <span key={cell.property}>{cellLabel(cell)}</span>
            ))}
          </div>
        )}
        <ul
          className={styles.rows}
          aria-label={props.fieldLabel}
          aria-describedby={problemId(props.id, props.fieldProblem)}
        >
          {props.rows.map((row, index) => {
            const problem = row.cells.some((cell) => cell.problem !== null);
            if (!problem && editing !== row.id) {
              return (
                <SavedListRow
                  key={row.id}
                  row={row}
                  onOpen={() => setEditing(row.id)}
                  buttonRef={(button) => {
                    if (button === null) opens.current.delete(row.id);
                    else opens.current.set(row.id, button);
                  }}
                />
              );
            }
            return (
              <EditingListRow
                key={row.id}
                id={props.id}
                row={row}
                name={
                  row.cells.find((cell) => cell.text !== "")?.text ??
                  copy.row(index + 1)
                }
                problem={problem}
                autoFocusRow={editing === row.id}
                onBlurRow={() => setEditing(null)}
                onCommitCell={(property, text) =>
                  props.onRowText(
                    props.plugin,
                    props.fieldKey,
                    row.id,
                    property,
                    text,
                  )
                }
                onRemove={() => remove(index, row)}
              />
            );
          })}
        </ul>
      </div>
    </>
  );
}
