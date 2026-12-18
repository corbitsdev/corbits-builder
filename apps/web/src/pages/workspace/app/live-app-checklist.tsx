import { useEffect, useRef } from "react";
import { Button } from "@corbits/react-ui";
import { Square, SquareCheck, X } from "lucide-react";
import { DocumentView, Markdown } from "@corbits-builder/plugin-ui/markdown";
import { wording } from "../../../config.ts";
import styles from "./live-app.module.css";
import { uiIconClass } from "../../../components/primitives.tsx";

const CHECKLIST_ITEM = /^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$/;
const CODE_FENCE = /^\s*(`{3,}|~{3,})/;
const text = wording.liveApp;

// Only a bare run of the opening fence's character, at least as long, closes it.
const closesFence = (line: string, fence: string) => {
  const bare = line.trim();
  const mark = fence[0];
  return (
    mark !== undefined &&
    bare.length >= fence.length &&
    bare.replaceAll(mark, "").length === 0
  );
};

type ChecklistItem = {
  done: boolean;
  title: string;
  evidence: string[];
  children: ChecklistItem[];
};
type ChecklistNote = { note: string };
type ChecklistEntry = ChecklistItem | ChecklistNote;

const append = (target: ChecklistItem | ChecklistNote, line: string) => {
  if ("note" in target)
    target.note = target.note === "" ? line : `${target.note}\n${line}`;
  else target.evidence.push(line);
};

function checklistEntries(markdown: string): ChecklistEntry[] {
  const entries: ChecklistEntry[] = [];
  const open: { indent: number; item: ChecklistItem }[] = [];
  let note: ChecklistNote | undefined;
  let fenced:
    | { target: ChecklistItem | ChecklistNote; fence: string }
    | undefined;
  for (const line of markdown.split("\n")) {
    if (fenced !== undefined) {
      append(fenced.target, line);
      if (closesFence(line, fenced.fence)) fenced = undefined;
      continue;
    }
    const match = CHECKLIST_ITEM.exec(line);
    if (match !== null) {
      const indent = match[1]!.length;
      const item = {
        done: match[2] !== " ",
        title: match[3]!.trim(),
        evidence: [],
        children: [],
      };
      while (open.length > 0 && open.at(-1)!.indent >= indent) open.pop();
      (open.at(-1)?.item.children ?? entries).push(item);
      open.push({ indent, item });
      note = undefined;
      continue;
    }
    if (line.trim() !== "") {
      const indent = /^\s*/.exec(line)![0].length;
      while (open.length > 0 && open.at(-1)!.indent >= indent) open.pop();
    }
    const item = open.at(-1)?.item;
    let target: ChecklistItem | ChecklistNote;
    if (item !== undefined) target = item;
    else if (line.trim() === "") {
      if (note !== undefined) note.note += "\n";
      continue;
    } else {
      if (note === undefined) {
        note = { note: "" };
        entries.push(note);
      }
      target = note;
    }
    append(target, line);
    const fence = CODE_FENCE.exec(line)?.[1];
    if (fence !== undefined) fenced = { target, fence };
  }
  return entries;
}

function evidenceText(lines: readonly string[]): string {
  const written = lines.filter((line) => line.trim() !== "");
  const indent = Math.min(
    ...written.map((line) => /^\s*/.exec(line)![0].length),
  );
  return lines
    .map((line) => line.slice(indent))
    .join("\n")
    .trim();
}

const countItems = (
  items: readonly ChecklistItem[],
): { done: number; total: number } =>
  items.reduce(
    (count, item) => {
      const children = countItems(item.children);
      return {
        done: count.done + (item.done ? 1 : 0) + children.done,
        total: count.total + 1 + children.total,
      };
    },
    { done: 0, total: 0 },
  );

function ChecklistRow({ item }: { item: ChecklistItem }) {
  const mark = item.done ? (
    <SquareCheck className={uiIconClass} aria-label={text.checklistDone} />
  ) : (
    <Square className={uiIconClass} aria-label={text.checklistOpen} />
  );
  const evidence = evidenceText(item.evidence);
  return (
    <li data-done={item.done ? "" : undefined}>
      {evidence === "" ? (
        <div className={styles.checklistRow}>
          {mark}
          <span>{item.title}</span>
        </div>
      ) : (
        <details>
          <summary className={styles.checklistRow}>
            {mark}
            <span>{item.title}</span>
          </summary>
          <div className={styles.checklistEvidence}>
            <DocumentView source={evidence} />
          </div>
        </details>
      )}
      {item.children.length === 0 ? null : (
        <ul className={styles.checklistChildren}>
          {item.children.map((child, index) => (
            <ChecklistRow key={index} item={child} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** The checklist as a popover over the floating bar: one compact row per item, evidence on demand. */
export function Checklist({
  markdown,
  onClose,
}: {
  markdown: string;
  onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => panel.current?.focus(), []);
  const entries = checklistEntries(markdown);
  const { done, total } = countItems(
    entries.filter((entry): entry is ChecklistItem => !("note" in entry)),
  );
  return (
    <aside
      ref={panel}
      className={styles.checklist}
      aria-label={text.checklistTitle}
      role="dialog"
      tabIndex={-1}
    >
      <header className={styles.checklistHeader}>
        <h3>{text.checklistTitle}</h3>
        <span className={styles.checklistProgress} role="status">
          {text.checklistProgress(done, total)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={text.checklistHide}
          title={text.checklistHide}
          onClick={onClose}
        >
          <X className={uiIconClass} aria-hidden="true" />
        </Button>
      </header>
      {total === 0 ? (
        <DocumentView source={markdown} />
      ) : (
        <ul className={styles.checklistItems}>
          {entries.map((entry, index) =>
            "note" in entry ? (
              <li key={index} className={styles.checklistNote}>
                <Markdown source={entry.note} />
              </li>
            ) : (
              <ChecklistRow key={index} item={entry} />
            ),
          )}
        </ul>
      )}
    </aside>
  );
}
