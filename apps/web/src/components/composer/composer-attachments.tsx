import { useRef, type RefObject } from "react";
import { Plus } from "lucide-react";
import {
  Attachment,
  AttachmentInfo,
  AttachmentPreview,
  AttachmentRemove,
  Attachments,
  PromptInputButton,
  type AttachmentItem,
} from "@corbits/react-ui";
import { wording } from "../../config.ts";
import styles from "./composer.module.css";
import { uiIcon } from "../primitives.tsx";
import { FileIcon, fileKind } from "../file-icon.tsx";

export function ComposerAttachmentStrip({
  files,
  inputRef,
  onRemove,
}: {
  files: readonly AttachmentItem[];
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onRemove: (id: string) => void;
}) {
  if (files.length === 0) return null;
  return (
    <div className={styles.attachments} data-slot="composer-attachments">
      <Attachments
        variant="stack"
        expanded
        total={files.length}
        returnFocusTo={inputRef}
      >
        {files.map((item) => (
          <Attachment key={item.id} data={item}>
            <AttachmentFace name={item.name} mediaType={item.mediaType} />
            <AttachmentInfo />
            <AttachmentRemove onClick={() => onRemove(item.id)} />
          </Attachment>
        ))}
      </Attachments>
    </div>
  );
}

/** A picture or a video shows itself; any other file shows the mark for its kind, without the
 * extension, which its name beside it already says. */
function AttachmentFace({
  name,
  mediaType,
}: {
  name: string;
  mediaType: string;
}) {
  const kind = fileKind(name, mediaType);
  if (kind === "image" || kind === "video") return <AttachmentPreview />;
  return (
    <span className={styles.attachmentIcon} aria-hidden="true">
      <FileIcon name={name} mediaType={mediaType} style={uiIcon} />
    </span>
  );
}

export function ComposerAttachButton({
  accept,
  onAdd,
}: {
  accept?: string | null;
  onAdd: (files: ArrayLike<File>) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  if (accept === null) return null;
  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        accept={accept}
        onChange={(event) => {
          if (event.target.files !== null) onAdd(event.target.files);
          event.target.value = "";
        }}
      />
      <PromptInputButton
        data-attach=""
        aria-label={wording.attach.add}
        title={wording.attach.add}
        onClick={() => fileInputRef.current?.click()}
      >
        <Plus style={uiIcon} aria-hidden="true" />
      </PromptInputButton>
    </>
  );
}
