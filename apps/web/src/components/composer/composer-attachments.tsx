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
            <AttachmentPreview />
            <AttachmentInfo />
            <AttachmentRemove onClick={() => onRemove(item.id)} />
          </Attachment>
        ))}
      </Attachments>
    </div>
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
