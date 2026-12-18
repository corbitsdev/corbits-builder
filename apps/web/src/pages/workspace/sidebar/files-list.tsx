import {
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from "react";
import { ChevronRight, Folder, Palette } from "lucide-react";
import { FileIcon } from "../../../components/file-icon.tsx";
import { wording } from "../../../config.ts";
import { SidebarScroll } from "../../../components/sidebar-shell/sidebar-shell.tsx";
import { SidebarHeading } from "./sidebar-heading.tsx";
import type { SidebarFile } from "./project-outline.ts";
import rowStyles from "./sidebar-row.module.css";
import styles from "./files-list.module.css";

export type { SidebarFile };

export type FilesListProps = {
  files: readonly SidebarFile[];
  /** The tab opened from the files, whose row is marked; null while none is. */
  shown: string | null;
  onOpen: (tab: string) => void;
  /** A small folder or file icon before each name. */
  icons?: boolean | undefined;
};

/** A row as the keys move through it: only the rows a fold does not hide. */
type KeyRow = {
  key: string;
  /** What a typed letter matches. */
  name: string;
  /** What Enter or Space does on it. */
  activate: (() => void) | null;
  /** The row it sits under; null at the top. */
  parent: string | null;
  /** Whether what it holds shows; null for a row that holds nothing. */
  expanded: boolean | null;
};

/** What every row takes to hold the tree's one tab stop. */
type ItemProps = Required<
  Pick<ComponentProps<"li">, "ref" | "tabIndex" | "onFocus">
>;

type FileItemProps = {
  file: SidebarFile;
  level: number;
  /** Some row in the list holds others, so every row leaves room for a chevron. */
  chevrons: boolean;
  folded: ReadonlySet<string>;
  shown: string | null;
  icons: boolean;
  activate: (file: SidebarFile) => (() => void) | null;
  onFold: (key: string) => void;
  itemProps: (key: string) => ItemProps;
};

const words = wording.projectShell;

const fileKey = (fileId: string) => `file:${fileId}`;
// Each level stands 1rem further in than the row that holds it.
const indent = (level: number) =>
  `calc(var(--space-2) + ${String(level - 1)}rem)`;

function flattenKeyRows(
  files: readonly SidebarFile[],
  folded: ReadonlySet<string>,
  activate: (file: SidebarFile) => (() => void) | null,
): KeyRow[] {
  const rows: KeyRow[] = [];
  const visit = (level: readonly SidebarFile[], parent: string | null) => {
    for (const file of level) {
      const key = fileKey(file.id);
      const expanded = file.files.length === 0 ? null : !folded.has(key);
      rows.push({
        key,
        name: file.name,
        activate: activate(file),
        parent,
        expanded,
      });
      if (expanded === true) visit(file.files, key);
    }
  };
  visit(files, null);
  return rows;
}

function nextLetterKey(
  rows: readonly KeyRow[],
  index: number,
  key: string,
): string | undefined {
  if (key.length !== 1) return undefined;
  const letter = key.toLowerCase();
  const after = [...rows.slice(index + 1), ...rows.slice(0, index + 1)];
  return after.find((each) => each.name.toLowerCase().startsWith(letter))?.key;
}

function handleFilesTreeKey(params: {
  event: KeyboardEvent<HTMLUListElement>;
  rows: readonly KeyRow[];
  items: ReadonlyMap<string, HTMLElement>;
  tabStop: string | undefined;
  focus: (key: string) => void;
  fold: (key: string) => void;
}) {
  const { event, rows, items, tabStop, focus, fold } = params;
  const on =
    [...items].find(([, element]) => element === event.target)?.[0] ?? tabStop;
  const index = rows.findIndex((row) => row.key === on);
  const row = rows[index];
  if (row === undefined || event.altKey || event.metaKey || event.ctrlKey)
    return;
  const move = (to: KeyRow | undefined) => {
    if (to !== undefined) focus(to.key);
  };
  const keyActions: Record<string, () => void> = {
    ArrowDown: () => move(rows[index + 1]),
    ArrowUp: () => move(rows[index - 1]),
    Home: () => move(rows[0]),
    End: () => move(rows.at(-1)),
    ArrowRight: () =>
      row.expanded === false
        ? fold(row.key)
        : row.expanded === true
          ? move(rows[index + 1])
          : undefined,
    ArrowLeft: () =>
      row.expanded === true
        ? fold(row.key)
        : row.parent !== null
          ? focus(row.parent)
          : undefined,
    Enter: () => row.activate?.(),
    " ": () => row.activate?.(),
  };
  const handler = keyActions[event.key];
  if (handler !== undefined) {
    handler();
    event.preventDefault();
    return;
  }
  const foundKey = nextLetterKey(rows, index, event.key);
  if (foundKey !== undefined) {
    focus(foundKey);
    event.preventDefault();
  }
}

export function FilesList({
  files,
  shown,
  onOpen,
  // The product owner first asked for no icons and may turn them off again here.
  icons = true,
}: FilesListProps) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const fold = (key: string) => {
    const next = new Set(folded);
    if (!next.delete(key)) next.add(key);
    setFolded(next);
  };
  // A file opens on its tab; a folder, which has none, folds.
  const activate = (file: SidebarFile) => {
    const { opens } = file;
    if (opens !== null) return () => onOpen(opens);
    return file.files.length > 0 ? () => fold(fileKey(file.id)) : null;
  };
  const rows = flattenKeyRows(files, folded, activate);
  const items = useRef(new Map<string, HTMLElement>());
  const [focused, setFocused] = useState<string | null>(null);
  // Tab enters at the row last focused, else the first.
  const tabStop =
    focused !== null && rows.some((row) => row.key === focused)
      ? focused
      : rows[0]?.key;
  const focus = (key: string) => {
    setFocused(key);
    items.current.get(key)?.focus();
  };
  const itemProps = (key: string): ItemProps => ({
    ref: (element) => {
      if (element === null) items.current.delete(key);
      else items.current.set(key, element);
    },
    tabIndex: key === tabStop ? 0 : -1,
    onFocus: (event) => {
      if (event.target === event.currentTarget) setFocused(key);
    },
  });
  // Until the project has a file there is no group.
  if (files.length === 0) return null;
  const chevrons = files.some((file) => file.files.length > 0);
  return (
    <section className={styles.files}>
      <SidebarHeading>{words.files}</SidebarHeading>
      <SidebarScroll>
        <ul
          role="tree"
          aria-label={words.files}
          className={styles.tree}
          onKeyDown={(event) =>
            handleFilesTreeKey({
              event,
              rows,
              items: items.current,
              tabStop,
              focus,
              fold,
            })
          }
        >
          {files.map((file) => (
            <FileItem
              key={file.id}
              file={file}
              level={1}
              chevrons={chevrons}
              folded={folded}
              shown={shown}
              icons={icons}
              activate={activate}
              onFold={fold}
              itemProps={itemProps}
            />
          ))}
        </ul>
      </SidebarScroll>
    </section>
  );
}

function FolderChevron({
  holds,
  onToggle,
}: {
  holds: boolean;
  onToggle: () => void;
}) {
  return (
    <span
      className={styles.arrowBox}
      onClick={
        holds
          ? (event) => {
              event.stopPropagation();
              onToggle();
            }
          : undefined
      }
    >
      {holds ? (
        <ChevronRight className={styles.arrow} aria-hidden="true" />
      ) : null}
    </span>
  );
}

/**
 * One file, and what it holds one level in. The one on the page has a faint fill.
 */
function FileItem(props: FileItemProps) {
  const {
    file,
    level,
    chevrons,
    folded,
    shown,
    icons,
    activate,
    onFold,
    itemProps,
  } = props;
  const key = fileKey(file.id);
  const holds = file.files.length > 0;
  const expanded = holds && !folded.has(key);
  const onActivate = activate(file);
  const isDesign =
    file.opens === "design" ||
    (file.opens?.startsWith("design:") ?? false) ||
    (file.opens?.startsWith("design_option") ?? false);
  const { name } = file;
  const iconProps = { className: styles.icon, "aria-hidden": true } as const;
  const icon = holds ? (
    <Folder {...iconProps} />
  ) : isDesign ? (
    <Palette {...iconProps} />
  ) : (
    <FileIcon name={name} {...iconProps} />
  );
  return (
    <li
      role="treeitem"
      aria-level={level}
      aria-expanded={holds ? expanded : undefined}
      aria-label={name}
      aria-current={
        file.opens !== null && file.opens === shown ? "page" : undefined
      }
      className={styles.file}
      {...itemProps(key)}
    >
      <span
        className={styles.row}
        data-opens={onActivate === null ? undefined : ""}
        style={{ paddingInlineStart: indent(level) }}
        title={name}
        onClick={onActivate ?? undefined}
      >
        {chevrons ? (
          <FolderChevron holds={holds} onToggle={() => onFold(key)} />
        ) : null}
        {icons ? icon : null}
        <span className={rowStyles.name}>{name}</span>
      </span>
      {expanded ? (
        <ul role="group" className={styles.tree}>
          {file.files.map((child) => (
            <FileItem
              key={child.id}
              {...props}
              file={child}
              level={level + 1}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
