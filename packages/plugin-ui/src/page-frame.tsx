import type { FilesAddress } from "@corbits-builder/schemas/artifact";
import styles from "./page-frame.module.css";

/**
 * A page exactly as it was made: a filed folder's page from the server's Files origin, or a page a
 * screen writes itself. The sandbox gives its scripts an origin of their own, so they reach
 * neither the interface nor the server.
 */
export function PageFrame(
  props: { title: string } & ({ files: FilesAddress } | { html: string }),
) {
  return (
    <iframe
      className={styles.frame}
      data-slot="page-frame"
      title={props.title}
      sandbox="allow-scripts allow-forms allow-modals"
      referrerPolicy="no-referrer"
      {...("files" in props
        ? { src: props.files.url }
        : { srcDoc: props.html })}
    />
  );
}
