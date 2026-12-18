import { useRef, type RefObject } from "react";
import { Plus } from "lucide-react";
import {
  Attachment,
  AttachmentPreview,
  AttachmentRemove,
  Attachments,
  PromptInputButton,
  type AttachmentItem,
} from "@corbits/react-ui";
import { wording } from "../../config.ts";
import styles from "./composer.module.css";
import { uiIconClass } from "../primitives.tsx";
import { FileIcon, fileKind } from "../file-icon.tsx";

export function ComposerAttachmentStrip({
  files,
  inputRef,
  onRemove,
}: {
  files: readonly AttachmentItem[];
  inputRef: RefObject<HTMLElement | null>;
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
            {isPicture(item) ? <AttachmentPreview /> : <FileFace item={item} />}
            <AttachmentRemove onClick={() => onRemove(item.id)} />
          </Attachment>
        ))}
      </Attachments>
    </div>
  );
}

const isPicture = (item: AttachmentItem) => {
  const kind = fileKind(item.name, item.mediaType);
  return kind === "image" || kind === "video";
};

/** The folder a file was dropped from, when the drop carried it; else its size. */
function fileNote(item: AttachmentItem): string {
  const parts = item.file?.webkitRelativePath.split("/") ?? [];
  const folder = parts.length > 1 ? parts.at(-2) : undefined;
  return folder ?? wording.attach.size(item.size);
}

/** A picture or a video shows itself, and needs no name. Any other file shows the mark for its
 * kind, without the extension its name already says, then its name and where it came from. */
function FileFace({ item }: { item: AttachmentItem }) {
  return (
    <>
      <span className={styles.attachmentIcon} aria-hidden="true">
        <FileIcon
          name={item.name}
          mediaType={item.mediaType}
          className={uiIconClass}
        />
      </span>
      <span className={styles.attachmentText}>
        <span className={styles.attachmentName}>{item.name}</span>
        <span className={styles.attachmentNote}>{fileNote(item)}</span>
      </span>
    </>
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
        <Plus className={uiIconClass} aria-hidden="true" />
      </PromptInputButton>
    </>
  );
}
