// What a publish question tells the person, and the app's address, opened in a new tab.
import { Fragment, type ReactNode } from "react";
import styles from "./said.module.css";

/**
 * The sentences a publish question says, read as one paragraph rather than a list of lines. The
 * address, when given, is data rather than prose, so it stands on its own line above them.
 */
export function Said({
  slot,
  address,
  sentences,
}: {
  slot: string;
  address?: { url: string; label: string } | undefined;
  sentences: readonly ReactNode[];
}) {
  const said = sentences.filter((sentence) => sentence !== null);
  return (
    <div className={styles.said} data-slot={slot}>
      {address === undefined ? null : (
        <p>
          <Address url={address.url} label={address.label} />
        </p>
      )}
      <p>
        {said.map((sentence, index) => (
          <Fragment key={index}>
            {index === 0 ? null : " "}
            {sentence}
          </Fragment>
        ))}
      </p>
    </div>
  );
}

/** label names the link for assistive tech when the address alone would not say what it is. */
export function Address({ url, label }: { url: string; label?: string }) {
  return (
    <a
      className={styles.address}
      data-slot="publish-address"
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
    >
      {url}
    </a>
  );
}
