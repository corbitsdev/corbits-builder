import type { JSX, ReactNode } from "react";
import {
  anchors,
  DEL,
  DOCUMENT_LINK,
  END,
  INS,
  MARKS,
  parse,
  type Block,
} from "./markdown-parse.ts";
import styles from "./markdown.module.css";

type InlineContext = {
  state: { open: string | null };
  images?: ReadonlyMap<string, string> | undefined;
  openDocument?: ((id: string) => void) | undefined;
};

// A checklist item, "- [ ] ..." or "- [x] ...", shows its box.
const TASK = /^\[([ xX])\]\s+/;
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|jpg|webp|gif|avif);/i;
const IMAGE_TOKEN = /!\[[^\]]*\]\((?:[^\s()]|\([^\s()]*\))+\)/g;

export function hasDiffMarkers(source: string): boolean {
  return source.includes(INS) || source.includes(DEL) || source.includes(END);
}

export function decodeDocumentId(encoded: string): string | undefined {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
}

function isPicturesOnly(text: string): boolean {
  const plain = text.replace(MARKS, "").trim();
  return plain.length > 0 && plain.replace(IMAGE_TOKEN, "").trim().length === 0;
}

function wrapDiff(
  node: JSX.Element,
  open: string | null,
  key: string,
): JSX.Element {
  if (open === INS) return <ins key={key}>{node}</ins>;
  if (open === DEL) return <del key={key}>{node}</del>;
  return node;
}

export function renderPicture(
  caption: string,
  path: string,
  images?: ReadonlyMap<string, string>,
  key?: string,
): JSX.Element {
  // A picture: shown when the caller resolved its path or it is
  // a safe inline raster image (never SVG); otherwise its caption stands in for it, as text.
  const src = images?.get(path) ?? (SAFE_DATA_IMAGE.test(path) ? path : null);
  if (src)
    return (
      <figure key={key} className={styles.figure}>
        <img src={src} alt={caption} />
        {caption ? <figcaption>{caption}</figcaption> : null}
      </figure>
    );
  return (
    <em key={key} className={styles.missingPicture}>
      {caption || "picture"} (picture in the documents download)
    </em>
  );
}

export function renderMention(
  id: string,
  label: ReactNode,
  openDocument: (id: string) => void,
  key?: string,
): JSX.Element {
  // An inline span rather than a button: a button never breaks across lines,
  // so a title in a sentence would jump to its own line and shed its
  // punctuation. No href, since a document has no address to open elsewhere.
  return (
    <span
      key={key}
      role="button"
      tabIndex={0}
      className={styles.mention}
      data-slot="document-mention"
      onClick={() => openDocument(id)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openDocument(id);
      }}
    >
      {label}
    </span>
  );
}

function renderLink(
  key: string,
  rawLabel: string,
  rawHref: string,
  ctx: InlineContext,
): ReactNode[] {
  // A model wrote this href: only http(s) may navigate; anything else shows as its words.
  const label = inline(rawLabel, key, ctx);
  const href = rawHref.replace(MARKS, "");
  if (href.startsWith(DOCUMENT_LINK) && ctx.openDocument !== undefined) {
    const id = decodeDocumentId(href.slice(DOCUMENT_LINK.length));
    if (id === undefined) return label;
    return [renderMention(id, label, ctx.openDocument, key)];
  }
  if (href.startsWith("#"))
    return [
      <a key={key} href={href}>
        {label}
      </a>,
    ];
  if (href.startsWith("https://") || href.startsWith("http://"))
    return [
      <a key={key} href={href} target="_blank" rel="noopener noreferrer">
        {label}
      </a>,
    ];
  return label;
}

/**
 * Inline spans: code, bold, italic, links, with tracked changes threaded through them.
 * Formatting is matched first so a change that starts outside a bold run and
 * ends inside it still renders as bold; the change state carries across.
 */
function inline(
  text: string,
  keyPrefix: string,
  ctx: InlineContext,
): ReactNode[] {
  const out: ReactNode[] = [];
  // One pass, longest markers first, so `**` never matches as two `*`; an
  // image before a link, since an image is a link with a `!` in front.
  const pattern =
    /(`[^`]+`)|!\[([^\]]*)\]\(((?:[^\s()]|\([^\s()]*\))+)\)|\[([^\]]+)\]\(((?:[^\s()]|\([^\s()]*\))+)\)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(_[^_]+_)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last)
      out.push(
        ...marked(
          text.slice(last, match.index),
          `${keyPrefix}-${index++}`,
          ctx.state,
        ),
      );
    const token = match[0];
    const key = `${keyPrefix}-${index++}`;
    if (token.startsWith("`")) {
      out.push(<code key={key}>{token.slice(1, -1).replace(MARKS, "")}</code>);
    } else if (token.startsWith("!") && match[3] !== undefined) {
      const wrapped = ctx.state.open === INS || ctx.state.open === DEL;
      out.push(
        wrapDiff(
          renderPicture(
            (match[2] ?? "").replace(MARKS, ""),
            match[3].replace(MARKS, ""),
            ctx.images,
            wrapped ? undefined : key,
          ),
          ctx.state.open,
          key,
        ),
      );
    } else if (match[4] !== undefined && match[5] !== undefined) {
      out.push(...renderLink(key, match[4], match[5], ctx));
    } else if (token.startsWith("**")) {
      out.push(
        <strong key={key}>{inline(token.slice(2, -2), key, ctx)}</strong>,
      );
    } else {
      out.push(<em key={key}>{inline(token.slice(1, -1), key, ctx)}</em>);
    }
    last = match.index + token.length;
  }
  if (last < text.length)
    out.push(...marked(text.slice(last), `${keyPrefix}-${index}`, ctx.state));
  return out;
}

/** Plain text with change marks, wrapped in ins/del; `state` carries an open run. */
function marked(
  text: string,
  keyPrefix: string,
  state: { open: string | null },
): ReactNode[] {
  const out: ReactNode[] = [];
  const wrap = (run: string, key: string) => {
    if (run.length === 0) return;
    if (state.open === INS) out.push(<ins key={key}>{run}</ins>);
    else if (state.open === DEL) out.push(<del key={key}>{run}</del>);
    else out.push(run);
  };
  let run = "";
  let index = 0;
  for (const char of text) {
    if (char === INS || char === DEL || char === END) {
      wrap(run, `${keyPrefix}-${index++}`);
      run = "";
      state.open = char === END ? null : char;
    } else {
      run += char;
    }
  }
  wrap(run, `${keyPrefix}-${index}`);
  return out;
}

function inlineOf(
  text: string,
  key: string,
  images?: ReadonlyMap<string, string>,
  openDocument?: (id: string) => void,
): ReactNode[] {
  return inline(text, key, { state: { open: null }, images, openDocument });
}

function renderList(
  block: Extract<Block, { kind: "list" }>,
  key: string,
  images?: ReadonlyMap<string, string>,
  openDocument?: (id: string) => void,
): JSX.Element {
  if (block.ordered)
    return (
      <ol key={key} start={block.start}>
        {block.items.map((item, at) => (
          <li key={`${key}-${at}`}>
            {inlineOf(item, `${key}-${at}`, images, openDocument)}
          </li>
        ))}
      </ol>
    );
  return (
    <ul key={key}>
      {block.items.map((item, at) => {
        const task = TASK.exec(item);
        return task ? (
          <li key={`${key}-${at}`} className={styles.task}>
            <input
              type="checkbox"
              checked={task[1] !== " "}
              disabled
              readOnly
            />{" "}
            {inlineOf(
              item.slice(task[0].length),
              `${key}-${at}`,
              images,
              openDocument,
            )}
          </li>
        ) : (
          <li key={`${key}-${at}`}>
            {inlineOf(item, `${key}-${at}`, images, openDocument)}
          </li>
        );
      })}
    </ul>
  );
}

function renderTable(
  block: Extract<Block, { kind: "table" }>,
  key: string,
): JSX.Element {
  return (
    <div key={key} className={styles.table} data-slot="prose-table">
      <table>
        <thead>
          <tr>
            {block.head.map((cell, at) => (
              <th key={`${key}-h${at}`}>{inlineOf(cell, `${key}-h${at}`)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, r) => (
            <tr key={`${key}-r${r}`}>
              {block.head.map((_, c) => (
                <td key={`${key}-r${r}-${c}`}>
                  {inlineOf(row[c] ?? "", `${key}-r${r}-${c}`)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function renderBlock(
  block: Block,
  key: string,
  section: string | undefined,
  images?: ReadonlyMap<string, string>,
  openDocument?: (id: string) => void,
): JSX.Element {
  switch (block.kind) {
    case "heading": {
      const Tag = `h${block.level}` as const;
      return (
        <Tag key={key} id={section}>
          {inlineOf(block.text, key, images, openDocument)}
        </Tag>
      );
    }
    case "list":
      return renderList(block, key, images, openDocument);
    case "quote":
      return (
        <blockquote key={key}>
          {inlineOf(block.text, key, images, openDocument)}
        </blockquote>
      );
    case "code":
      return (
        <pre key={key}>
          <code>{block.text}</code>
        </pre>
      );
    case "table":
      return renderTable(block, key);
    case "rule":
      return <hr key={key} />;
    default: {
      // A paragraph made only of pictures is figures of its own, never figures inside a paragraph.
      if (isPicturesOnly(block.text))
        return (
          <div key={key}>{inlineOf(block.text, key, images, openDocument)}</div>
        );
      return <p key={key}>{inlineOf(block.text, key, images, openDocument)}</p>;
    }
  }
}

export function renderDiffProse(
  source: string,
  reading: boolean,
  images?: ReadonlyMap<string, string>,
  openDocument?: (id: string) => void,
): JSX.Element {
  const blocks = parse(source);
  const sections = reading ? anchors(blocks) : [];
  return (
    <div
      className={styles.prose}
      data-slot="prose"
      data-diff=""
      data-document={reading ? "" : undefined}
    >
      {blocks.map((block, index) =>
        renderBlock(block, `b${index}`, sections[index], images, openDocument),
      )}
    </div>
  );
}
