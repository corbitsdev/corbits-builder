import { useMemo, type JSX } from "react";
import { Streamdown, type Components, type ExtraProps } from "streamdown";
import {
  decodeDocumentId,
  hasDiffMarkers,
  renderDiffProse,
  renderMention,
  renderPicture,
} from "./markdown-diff.tsx";
import { DOCUMENT_LINK } from "./markdown-parse.ts";
import styles from "./markdown.module.css";

export { DEL, DOCUMENT_LINK, END, INS } from "./markdown-parse.ts";

type HastElement = NonNullable<ExtraProps["node"]>;
type HastChild = HastElement["children"][number];

const EMPTY_REHYPE_PLUGINS: never[] = [];
const LINK_SAFETY = { enabled: false } as const;

const passThroughUrl = (url: string): string => url;

function isSingleImage(node: HastElement | undefined): boolean {
  if (!node) return false;
  const significant = node.children.filter(
    (child) => !(child.type === "text" && child.value.trim() === ""),
  );
  return (
    significant.length === 1 &&
    significant[0]?.type === "element" &&
    significant[0].tagName === "img"
  );
}

function nodeText(node: HastElement | HastChild | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(nodeText).join("");
  return "";
}

function sectionSlug(text: string): string {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return `section-${words}`;
}

function createAnchorResolver(): (
  node: HastElement | undefined,
) => string | undefined {
  const assigned = new WeakMap<HastElement, string>();
  const seen = new Map<string, number>();
  return (node) => {
    if (!node) return undefined;
    const existing = assigned.get(node);
    if (existing !== undefined) return existing;
    const base = sectionSlug(nodeText(node));
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    const id = count === 1 ? base : `${base}-${count}`;
    assigned.set(node, id);
    return id;
  };
}

const BASE_COMPONENTS: Components = {
  p: ({ children, node }) =>
    // A paragraph that is one picture is a figure of its own, not a picture inside a paragraph.
    isSingleImage(node) ? <div>{children}</div> : <p>{children}</p>,
  strong: ({ children }) => <strong>{children}</strong>,
  em: ({ children }) => <em>{children}</em>,
  ul: ({ children }) => <ul>{children}</ul>,
  ol: ({ children, start }) => <ol start={start}>{children}</ol>,
  li: ({ children, className }) => (
    <li
      className={
        className?.includes("task-list-item") ? styles.task : undefined
      }
    >
      {children}
    </li>
  ),
  blockquote: ({ children }) => <blockquote>{children}</blockquote>,
  pre: ({ children }) => <pre>{children}</pre>,
  code: ({ children }) => <code>{children}</code>,
  hr: () => <hr />,
  table: ({ children }) => (
    <div className={styles.table} data-slot="prose-table">
      <table>{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead>{children}</thead>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => <tr>{children}</tr>,
  th: ({ children }) => <th>{children}</th>,
  td: ({ children }) => <td>{children}</td>,
  // A draft's own `#` is a section within the page, never the page's title,
  // so the scale starts at h2 and stops at h4.
  h1: ({ children }) => <h2>{children}</h2>,
  h2: ({ children }) => <h3>{children}</h3>,
  h3: ({ children }) => <h4>{children}</h4>,
  h4: ({ children }) => <h4>{children}</h4>,
  h5: ({ children }) => <h4>{children}</h4>,
  h6: ({ children }) => <h4>{children}</h4>,
};

function createComponents(
  reading: boolean,
  images?: ReadonlyMap<string, string>,
  openDocument?: (id: string) => void,
): Components {
  const anchorOf = reading ? createAnchorResolver() : undefined;
  const headings: Components = anchorOf
    ? {
        h1: ({ children, node }) => <h2 id={anchorOf(node)}>{children}</h2>,
        h2: ({ children, node }) => <h3 id={anchorOf(node)}>{children}</h3>,
        h3: ({ children, node }) => <h4 id={anchorOf(node)}>{children}</h4>,
        h4: ({ children, node }) => <h4 id={anchorOf(node)}>{children}</h4>,
        h5: ({ children, node }) => <h4 id={anchorOf(node)}>{children}</h4>,
        h6: ({ children, node }) => <h4 id={anchorOf(node)}>{children}</h4>,
      }
    : {};

  return {
    ...BASE_COMPONENTS,
    ...headings,
    a: ({ href, children }) => {
      // A model wrote this href: only http(s), document:, and in-page # anchors may navigate;
      // anything else shows as its words.
      if (href === undefined) return <>{children}</>;
      if (href.startsWith(DOCUMENT_LINK) && openDocument !== undefined) {
        const id = decodeDocumentId(href.slice(DOCUMENT_LINK.length));
        if (id === undefined) return <>{children}</>;
        return renderMention(id, children, openDocument);
      }
      if (href.startsWith("#")) {
        return <a href={href}>{children}</a>;
      }
      if (href.startsWith("https://") || href.startsWith("http://")) {
        return (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        );
      }
      return <>{children}</>;
    },
    img: ({ src, alt }) =>
      renderPicture(alt ?? "", typeof src === "string" ? src : "", images),
  };
}

export type MarkdownProps = {
  source: string;
  /** Pictures the source names, by the path it gives them. */
  images?: ReadonlyMap<string, string>;
  /** Opens a `document:` link; without it such a link shows as its words. */
  openDocument?: (id: string) => void;
  /** True while the source is still streaming in. */
  isAnimating?: boolean | undefined;
};

export type DocumentViewProps = MarkdownProps;

function StreamdownProse({
  source,
  images,
  openDocument,
  isAnimating,
  reading,
}: MarkdownProps & { reading: boolean }): JSX.Element {
  // When reading a document, rebuild the anchor resolver whenever the source changes
  // so repeated headings keep deterministic `section-<words>-<n>` suffixes.
  const anchorKey = reading ? source : undefined;
  const components = useMemo(
    () => createComponents(reading, images, openDocument),
    // anchorKey forces a fresh anchor resolver per document source while keeping
    // streaming chat blocks memoized when reading is false.
    // oxlint-disable-next-line react/exhaustive-deps
    [reading, images, openDocument, anchorKey],
  );

  const streaming = isAnimating === true;

  return (
    <Streamdown
      className={styles.prose}
      data-slot="prose"
      data-document={reading ? "" : undefined}
      mode={streaming ? "streaming" : "static"}
      isAnimating={isAnimating}
      parseIncompleteMarkdown={streaming}
      controls={false}
      linkSafety={LINK_SAFETY}
      rehypePlugins={EMPTY_REHYPE_PLUGINS}
      urlTransform={passThroughUrl}
      components={components}
    >
      {source}
    </Streamdown>
  );
}

function prose(props: MarkdownProps, reading: boolean): JSX.Element {
  if (hasDiffMarkers(props.source)) {
    return renderDiffProse(
      props.source,
      reading,
      props.images,
      props.openDocument,
    );
  }
  return <StreamdownProse {...props} reading={reading} />;
}

/** A passage of markdown inside something else, such as a message. */
export const Markdown = (props: MarkdownProps) => prose(props, false);

/**
 * A whole document read for itself: running text keeps a reading measure, and each section's
 * heading carries its anchor, so `#section-<words>` links to it.
 */
export const DocumentView = (props: DocumentViewProps) => prose(props, true);
