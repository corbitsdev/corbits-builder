import { useEffect, useRef, useState } from "react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import {
  type AttachmentItem,
  type AttachmentRejection,
  useAttachments,
} from "@corbits/react-ui";
import { toast } from "sonner";
import { wording } from "../../../config.ts";
import { composerKey, useUnsent } from "../../../lib/unsent.ts";
import {
  sendMessage,
  type ConversationTurn,
} from "../../../api/conversation.ts";
import { acceptedMaterials, attachMaterials } from "../../../api/artifacts.ts";
import { keys } from "../../../queries/keys.ts";
import {
  humanFault,
  humanFaultWithCode,
  responseCode,
} from "../../../lib/human-fault.ts";
import {
  latestTurnAt,
  SENDING,
  type SentMessage,
} from "../chat/pending-sends.ts";
import type { RoomComposer } from "./room-composer-parts.tsx";

export function acceptedMaterialsQuery(projectId: string) {
  return queryOptions({
    queryKey: keys.acceptedMaterials.of(projectId),
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => acceptedMaterials(projectId),
  });
}

function openingDraft(
  projectId: string,
  openingMessage: string | undefined,
): SentMessage[] {
  const text = openingMessage?.trim();
  if (text === undefined || text.length === 0) return [];
  return [
    {
      id: `opening:${projectId}`,
      author: "me",
      body: text,
      at: new Date(0).toISOString(),
      after: Number.NEGATIVE_INFINITY,
    },
  ];
}

function rejectionText(
  rejection: AttachmentRejection<File>,
  limits: { maxFiles: number; maxFileBytes: number },
): string {
  if (rejection.reason === "too-many")
    return wording.attach.tooMany(limits.maxFiles);
  if (rejection.reason === "too-large")
    return wording.attach.tooLarge(rejection.file.name, limits.maxFileBytes);
  return wording.attach.duplicate(rejection.file.name);
}

async function attachFaultText(cause: unknown): Promise<string> {
  const code = await responseCode(cause);
  return (
    (code === undefined ? undefined : wording.attach.fault[code]) ??
    humanFault(cause, wording.attach.notSent)
  );
}

const notSent = wording.message.notSent;

function useComposerAttachments(projectId: string) {
  const limits = useQuery(acceptedMaterialsQuery(projectId)).data;
  const [files, setFiles] = useState<readonly AttachmentItem[]>([]);
  const [attachFault, setAttachFault] = useState<string | null>(null);
  const intake = useAttachments({
    attachments: files,
    ...(limits === undefined
      ? {}
      : { maxFiles: limits.maxFiles, maxFileBytes: limits.maxFileBytes }),
  });

  const addFiles = (picked: ArrayLike<File>) => {
    if (limits === undefined || picked.length === 0) return;
    const { accepted: taken, rejected } = intake.add(picked);
    let total = files.reduce((sum, item) => sum + item.size, 0);
    const fitting = taken.filter((item) => {
      if (total + item.size > limits.maxTotalBytes) return false;
      total += item.size;
      return true;
    });
    const refused = rejected[0];
    if (refused !== undefined) setAttachFault(rejectionText(refused, limits));
    else if (fitting.length < taken.length)
      setAttachFault(wording.attach.tooLargeTotal(limits.maxTotalBytes));
    else setAttachFault(null);
    setFiles((current) => [...current, ...fitting]);
  };

  const removeFile = (id: string) => {
    setFiles((current) => current.filter((held) => held.id !== id));
    setAttachFault(null);
  };

  const clearFiles = () => {
    setFiles([]);
    setAttachFault(null);
  };

  const accept =
    limits === undefined || limits.mimeTypes.length === 0
      ? null
      : limits.mimeTypes.join(",");

  return {
    files,
    setFiles,
    attachFault,
    setAttachFault,
    accept,
    addFiles,
    removeFile,
    clearFiles,
  };
}

function useOpeningFocus(
  projectId: string,
  openingMessage: string | undefined,
  inputRef: React.RefObject<HTMLTextAreaElement | null>,
) {
  // A project just started could be typed into while it opened, and the box that was typed in
  // is gone; the cursor carries on in this one, after the words.
  useEffect(() => {
    if (openingMessage === undefined) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const box = inputRef.current;
    if (box === null) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }, [projectId, openingMessage, inputRef]);
}

function pendingMessage(
  words: string,
  mirror: readonly ConversationTurn[],
  attached?: readonly AttachmentItem[],
): SentMessage {
  return {
    id: `${SENDING}${String(Date.now())}`,
    author: "me",
    body: words,
    at: new Date().toISOString(),
    after: latestTurnAt(mirror),
    ...(attached === undefined
      ? {}
      : {
          files: attached.map((item) => ({
            kind: "file" as const,
            name: item.name,
            mediaType: item.mediaType,
          })),
        }),
  };
}

type ComposerActionsParams = {
  projectId: string;
  mirror: readonly ConversationTurn[];
  text: string;
  setText: React.Dispatch<React.SetStateAction<string>>;
  sending: boolean;
  setSending: (sending: boolean) => void;
  setFailed: (failed: boolean) => void;
  setFault: (fault: string | null) => void;
  setAwaitingSince: (at: number | null) => void;
  setSent: React.Dispatch<React.SetStateAction<SentMessage[]>>;
  att: ReturnType<typeof useComposerAttachments>;
  onChanged: () => void;
  reload: () => void;
};

function useComposerActions(params: ComposerActionsParams) {
  const startSend = () => {
    params.setSending(true);
    params.setFailed(false);
    params.setFault(null);
    params.att.setAttachFault(null);
    params.setAwaitingSince(Date.now());
  };
  const mail = async (body: string, clearBox = false): Promise<boolean> => {
    const words = body.trim();
    if (words.length === 0 || params.sending) return false;
    startSend();
    const pending = pendingMessage(words, params.mirror);
    params.setSent((previous) => [...previous, pending]);
    if (clearBox) params.setText("");
    try {
      const { message } = await sendMessage(params.projectId, words);
      params.setSent((prev) =>
        prev.map((item) =>
          item === pending ? { ...pending, ...message } : item,
        ),
      );
      params.reload();
      params.onChanged();
      return true;
    } catch (cause) {
      params.setAwaitingSince(null);
      params.setSent((prev) => prev.filter((item) => item !== pending));
      if (clearBox)
        params.setText((current) => (current === "" ? words : current));
      const message = await humanFaultWithCode(cause, notSent);
      params.setFailed(true);
      params.setFault(message);
      toast.error(message);
      return false;
    } finally {
      params.setSending(false);
    }
  };
  const sendFiles = async (): Promise<boolean> => {
    if (params.sending) return false;
    const words = params.text.trim();
    const attached = params.att.files;
    startSend();
    const pending = pendingMessage(words, params.mirror, attached);
    params.setSent((previous) => [...previous, pending]);
    params.setText("");
    params.att.setFiles([]);
    try {
      await attachMaterials(
        params.projectId,
        attached.flatMap((item) =>
          item.file === undefined ? [] : [item.file],
        ),
        words.length === 0 ? undefined : words,
      );
      if (words.length === 0)
        params.setSent((prev) => prev.filter((item) => item !== pending));
      params.reload();
      params.onChanged();
      return true;
    } catch (cause) {
      params.setAwaitingSince(null);
      params.setSent((prev) => prev.filter((item) => item !== pending));
      params.setText((current) => (current === "" ? words : current));
      params.att.setFiles(attached);
      params.att.setAttachFault(await attachFaultText(cause));
      return false;
    } finally {
      params.setSending(false);
    }
  };
  return { mail, sendFiles };
}

export function useComposer({
  projectId,
  openingMessage,
  mirror,
  onChanged,
  reload,
}: {
  projectId: string;
  /** What the person typed to start the project, shown as sent until the room has it. */
  openingMessage: string | undefined;
  /** The committed transcript, which a message sent now comes after. */
  mirror: readonly ConversationTurn[];
  onChanged: () => void;
  reload: () => void;
}) {
  const [sent, setSent] = useState<SentMessage[]>(() =>
    openingDraft(projectId, openingMessage),
  );
  const [text, setText] = useUnsent(composerKey(projectId));
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [fault, setFault] = useState<string | null>(null);
  const [awaitingSince, setAwaitingSince] = useState<number | null>(null);
  const att = useComposerAttachments(projectId);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useOpeningFocus(projectId, openingMessage, inputRef);
  const { mail, sendFiles } = useComposerActions({
    projectId,
    mirror,
    text,
    setText,
    sending,
    setSending,
    setFailed,
    setFault,
    setAwaitingSince,
    setSent,
    att,
    onChanged,
    reload,
  });

  return {
    text,
    setText,
    inputRef,
    sent,
    sending,
    setSending,
    failed,
    fault,
    fail: (message: string) => {
      setFailed(true);
      setFault(message);
    },
    awaitingSince,
    mail,
    sendFiles,
    box: {
      text,
      onTextChange: setText,
      inputRef,
      attachments: {
        files: att.files,
        accept: att.accept,
        fault: att.attachFault,
        onAdd: att.addFiles,
        onRemove: att.removeFile,
        onClear: att.clearFiles,
      },
      sendFault: failed && fault !== null ? fault : null,
    } satisfies Pick<
      RoomComposer,
      "text" | "onTextChange" | "inputRef" | "attachments" | "sendFault"
    >,
  };
}
