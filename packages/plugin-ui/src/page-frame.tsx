import type {
  DesignPartRecord,
  FilesAddress,
} from "@corbits-builder/schemas/artifact";
import type { ReactNode } from "react";
import styles from "./page-frame.module.css";
import { sizeText, type PartSize } from "./parts.ts";

/**
 * A page exactly as it was made: a filed folder's page from the server's Files origin, or a page a
 * screen writes itself. The sandbox gives its scripts an origin of their own, so they reach
 * neither the interface nor the server. Downloads are allowed, as the Files origin's own policy
 * allows them, so a filed zip's link saves it.
 */
export function PageFrame(
  props: { title: string } & ({ files: FilesAddress } | { html: string }),
) {
  return (
    <iframe
      className={styles.frame}
      data-slot="page-frame"
      title={props.title}
      sandbox="allow-scripts allow-forms allow-modals allow-downloads"
      referrerPolicy="no-referrer"
      {...("files" in props
        ? { src: props.files.url }
        : { srcDoc: props.html })}
    />
  );
}

/**
 * A form factor's own live page in a plain box of one of its sizes, under its name. A room smaller
 * than the box scrolls to the rest of it. Children lie over the page, as comment pins do.
 */
export function SizedPage({
  files,
  part,
  size,
  route,
  children,
}: {
  files: FilesAddress;
  part: DesignPartRecord;
  size: PartSize;
  route?: string;
  children?: ReactNode;
}) {
  const url = `${files.url}parts/${part.key}/index.html${route === undefined ? "" : `#/${route}`}`;
  return (
    <div className={styles.room} data-slot="sized-page">
      <div className={styles.sized}>
        <p className={styles.caption}>
          <strong>{part.label}</strong> {sizeText(size)}
        </p>
        <div
          className={styles.box}
          style={{ width: size.width, height: size.height }}
        >
          <PageFrame
            files={{ ...files, url }}
            title={`${part.label}, ${sizeText(size)}`}
          />
          {children}
        </div>
      </div>
    </div>
  );
}
