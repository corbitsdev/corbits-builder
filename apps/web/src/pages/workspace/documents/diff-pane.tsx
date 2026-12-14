import { InlineNote } from "../../../components/ui/components.tsx";
import { wording } from "../../../config.ts";
import { diffLines } from "./diff-lines.ts";
import styles from "./diff-pane.module.css";

export function DiffPane({
  before,
  after,
  beforeVersion,
  afterVersion,
  hideRange = false,
}: {
  before: string | null;
  after: string;
  beforeVersion: number | null;
  afterVersion: number | null;
  /** The comparison header already names the versions. */
  hideRange?: boolean;
}) {
  if (before === null || beforeVersion === null || afterVersion === null) {
    return <InlineNote>{wording.versions.noEarlier}</InlineNote>;
  }
  const lines = diffLines(before, after);
  return (
    <article className={styles.read} data-slot="diff-pane">
      {hideRange ? null : (
        <InlineNote>
          {wording.versions.range(beforeVersion, afterVersion)}
        </InlineNote>
      )}
      <pre className={styles.lines}>
        {lines.map((line, index) => (
          <div key={`${line.sign}:${String(index)}`}>
            {line.sign}
            {line.text}
          </div>
        ))}
      </pre>
    </article>
  );
}
