import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
/**
 * The ask to approve the documents, as one card: what is asked, a lone document's own summary in
 * a line, and each document as a chip that opens it. The host answers it from the screen's
 * decision: one Approve for them all, or what the person types in the prompt box. Settles to one
 * line once answered.
 */
import { DocumentBlock } from "@corbits-builder/plugin-ui/document-block";
import { Markdown } from "@corbits-builder/plugin-ui/markdown";
import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import {
  ScreenCard,
  ScreenSettledLine,
} from "@corbits-builder/plugin-ui/screen-card";
import { filedOf, type Host, text } from "./definition.ts";
import type { Input, Output } from "./schema.ts";
import styles from "./view.module.css";

type Props = ScreenViewProps<
  typeof Input.infer,
  typeof Output.infer,
  typeof Input.infer,
  Host
>;

export function ApproveDocuments({
  prepared: { input, resources: host },
  answer,
  openDocument,
}: Props) {
  const { filed, missing } = filedOf(host.documents.list, input.kinds);
  if (answer !== undefined) {
    const titles = new Map(
      host.documents.list.map((document) => [document.kind, document.title]),
    );
    return (
      <ScreenSettledLine>
        {text.settled(
          answer.approved.map(({ kind }) => kind),
          titles,
        )}
      </ScreenSettledLine>
    );
  }
  if (openDocument === undefined)
    throw new Error("The document approval screen requires openDocument.");
  const open = openDocument;
  // A lone document's own summary says what is being approved; several speak through their chips.
  const [only, ...others] = filed;
  const summary =
    only !== undefined && others.length === 0 && missing.length === 0
      ? only.summary
      : undefined;
  return (
    <ScreenCard title={text.ask(input.kinds)} actions={<ScreenActions />}>
      {summary === undefined ? null : (
        <div className={styles.summary}>
          <Markdown source={summary} />
        </div>
      )}
      <ul className={styles.documents} data-slot="approve-documents">
        {filed.map((document) => (
          <li key={document.kind}>
            <DocumentBlock
              compact
              kind={document.kind}
              title={document.title}
              version={document.version}
              note={
                document.approvedVersion === document.version
                  ? text.approved
                  : undefined
              }
              onOpen={open}
            />
          </li>
        ))}
        {missing.map((kind) => (
          <li key={kind} className={styles.meta}>
            {text.notFiled(kind)}
          </li>
        ))}
      </ul>
    </ScreenCard>
  );
}

export default ApproveDocuments;
