import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type SetStateAction,
} from "react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ConversationStatus } from "@corbits-builder/schemas/conversation";
import {
  type AttachmentItem,
  type AttachmentRejection,
  useAttachments,
} from "@corbits/react-ui";
import { toast } from "sonner";
import { wording } from "../../../config.ts";
import { distinctlyNamed } from "../../../lib/distinct-names.ts";
import { focusAtEnd } from "../../../components/composer/typing-field.ts";
import {
  composerKey,
  readUnsent,
  useHasUnsent,
  writeUnsent,
} from "../../../lib/unsent.ts";
import { sendMessage } from "../../../api/conversation.ts";
import { acceptedMaterials, attachMaterials } from "../../../api/artifacts.ts";
import { keys } from "../../../queries/keys.ts";
import {
  humanFault,
  humanFaultWithCode,
  responseCode,
} from "../../../lib/human-fault.ts";
import type { DraftComposer } from "./prompt-box.types.ts";

export type OptimisticSend = {
  id: string;
  text: string;
  at: number;
  seq?: number;
  sending: boolean;
  /** `file` redraws the picture once the composer revokes `url`. */
  files?: {
    kind: "file";
    name: string;
    mediaType: string;
    url?: string;
    file?: File;
  }[];
};

export type SendState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "failed"; message: string; atSeq: number };

type ComposerActionsParams = {
  projectId: string;
  readText: () => string;
  setText: React.Dispatch<React.SetStateAction<string>>;
  sending: boolean;
  setSendState: React.Dispatch<React.SetStateAction<SendState>>;
  conversationSeq: number;
  setSent: React.Dispatch<React.SetStateAction<OptimisticSend[]>>;
  att: ReturnType<typeof useComposerAttachments>;
  onChanged: () => void;
  reload: () => void;
};

const IDLE_SEND_STATE: SendState = { kind: "idle" };
const SENDING_STATE: SendState = { kind: "sending" };
const notSent = wording.message.notSent;

/** Clears a failed send state once the server confirms work or advances past `atSeq`. */
export function resolveSendState(
  state: SendState,
  conversationSeq: number,
  conversationStatus: ConversationStatus,
): SendState {
  if (state.kind !== "failed") return state;
  if (conversationStatus === "working" || conversationSeq > state.atSeq) {
    return IDLE_SEND_STATE;
  }
  return state;
}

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
): OptimisticSend[] {
  const text = openingMessage?.trim();
  if (text === undefined || text.length === 0) return [];
  return [
    {
      id: `opening:${projectId}`,
      text,
      at: 0,
      sending: false,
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

const heldFiles = (items: readonly AttachmentItem[]): File[] =>
  items.flatMap((item) => (item.file === undefined ? [] : [item.file]));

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

  const addFiles = async (picked: ArrayLike<File>) => {
    if (limits === undefined || picked.length === 0) return;
    const named = await distinctlyNamed(files, Array.from(picked));
    const { accepted: taken, rejected } = intake.add(named);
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
  inputRef: React.RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (openingMessage === undefined) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const box = inputRef.current;
    if (box === null) return;
    focusAtEnd(box);
  }, [projectId, openingMessage, inputRef]);
}

function useComposerActions(params: ComposerActionsParams) {
  const startSend = () => {
    params.setSendState(SENDING_STATE);
    params.att.setAttachFault(null);
  };

  const finishSend = () => {
    params.setSendState((current) =>
      current.kind === "sending" ? IDLE_SEND_STATE : current,
    );
  };

  const mail = async (body: string, clearBox = false): Promise<boolean> => {
    const words = body.trim();
    if (words.length === 0 || params.sending) return false;
    startSend();
    const pending: OptimisticSend = {
      id: `sending:${String(Date.now())}`,
      text: words,
      at: Date.now(),
      sending: true,
    };
    params.setSent((previous) => [...previous, pending]);
    if (clearBox) params.setText("");
    try {
      const receipt = await sendMessage(params.projectId, words);
      params.setSent((prev) =>
        prev.map((item) =>
          item === pending
            ? {
                ...pending,
                seq: receipt.seq,
                at: Date.parse(receipt.at) || pending.at,
                sending: false,
              }
            : item,
        ),
      );
      params.reload();
      params.onChanged();
      return true;
    } catch (cause) {
      params.setSent((prev) => prev.filter((item) => item !== pending));
      if (clearBox)
        params.setText((current) => (current === "" ? words : current));
      const message = await humanFaultWithCode(cause, notSent);
      params.setSendState({
        kind: "failed",
        message,
        atSeq: params.conversationSeq,
      });
      toast.error(message);
      return false;
    } finally {
      finishSend();
    }
  };

  const sendFiles = async (): Promise<boolean> => {
    if (params.sending) return false;
    const words = params.readText().trim();
    const attached = params.att.files;
    startSend();
    const pendingFiles: NonNullable<OptimisticSend["files"]> = attached.map(
      (item) => ({
        kind: "file",
        name: item.name,
        mediaType: item.mediaType,
        ...(item.url === undefined ? {} : { url: item.url }),
        ...(item.file === undefined ? {} : { file: item.file }),
      }),
    );
    const pending: OptimisticSend = {
      id: `sending:${String(Date.now())}`,
      text: words,
      at: Date.now(),
      sending: true,
      files: pendingFiles,
    };
    params.setSent((previous) => [...previous, pending]);
    params.setText("");
    params.att.setFiles([]);
    try {
      await attachMaterials(
        params.projectId,
        heldFiles(attached),
        words.length === 0 ? undefined : words,
      );
      params.setSent((prev) => prev.filter((item) => item !== pending));
      params.reload();
      params.onChanged();
      return true;
    } catch (cause) {
      params.setSent((prev) => prev.filter((item) => item !== pending));
      params.setText((current) => (current === "" ? words : current));
      params.att.setFiles(attached);
      params.att.setAttachFault(await attachFaultText(cause));
      return false;
    } finally {
      finishSend();
    }
  };

  /**
   * Uploads the attached files for an answer to name; resolves their artifact ids, or undefined
   * when the upload failed. The files stay in the box until the answer is accepted.
   */
  const uploadFiles = async (): Promise<string[] | undefined> => {
    const files = heldFiles(params.att.files);
    if (files.length === 0) return [];
    params.att.setAttachFault(null);
    try {
      const { materials } = await attachMaterials(
        params.projectId,
        files,
        undefined,
        { deliver: false },
      );
      return materials.map(({ artifactId }) => artifactId);
    } catch (cause) {
      params.att.setAttachFault(await attachFaultText(cause));
      return undefined;
    }
  };

  return { mail, sendFiles, uploadFiles };
}

export function useComposer({
  projectId,
  openingMessage,
  conversationSeq,
  conversationStatus,
  onChanged,
  reload,
}: {
  projectId: string;
  /** What the person typed to start the project, shown as sent until the room has it. */
  openingMessage: string | undefined;
  /** Latest durable conversation sequence, used to clear stale local send failures. */
  conversationSeq: number;
  /** Latest durable conversation status, used to clear stale local send failures. */
  conversationStatus: ConversationStatus;
  onChanged: () => void;
  reload: () => void;
}) {
  const [sent, setSent] = useState<OptimisticSend[]>(() =>
    openingDraft(projectId, openingMessage),
  );
  const draftKey = composerKey(projectId);
  const typed = useHasUnsent(draftKey);
  const readText = () => readUnsent(draftKey);
  const setText = (next: SetStateAction<string>) => writeUnsent(draftKey, next);
  const [rawSendState, setSendState] = useState<SendState>(IDLE_SEND_STATE);
  const sendState = resolveSendState(
    rawSendState,
    conversationSeq,
    conversationStatus,
  );
  const sending = sendState.kind === "sending";
  const failed = sendState.kind === "failed";
  const fault = sendState.kind === "failed" ? sendState.message : null;
  const setSending = useCallback((active: boolean) => {
    setSendState((current) => {
      if (active) return SENDING_STATE;
      return current.kind === "sending" ? IDLE_SEND_STATE : current;
    });
  }, []);
  const onTextChange = (next: string) => {
    setText(next);
    setSendState((current) =>
      current.kind === "failed" ? IDLE_SEND_STATE : current,
    );
  };
  const att = useComposerAttachments(projectId);
  const inputRef = useRef<HTMLElement>(null);
  useOpeningFocus(projectId, openingMessage, inputRef);
  const { mail, sendFiles, uploadFiles } = useComposerActions({
    projectId,
    readText,
    setText,
    sending,
    setSendState,
    conversationSeq,
    setSent,
    att,
    onChanged,
    reload,
  });

  return {
    typed,
    readText,
    setText,
    inputRef,
    sent,
    sendState,
    sending,
    setSending,
    failed,
    fault,
    mail,
    sendFiles,
    uploadFiles,
    clearFiles: att.clearFiles,
    box: {
      draftKey,
      onTextChange,
      inputRef,
      attachments: {
        files: att.files,
        accept: att.accept,
        fault: att.attachFault,
        onAdd: (picked) => {
          void att.addFiles(picked);
        },
        onRemove: att.removeFile,
        onClear: att.clearFiles,
      },
      sendFault: fault,
    } satisfies Pick<
      DraftComposer,
      "draftKey" | "onTextChange" | "inputRef" | "attachments" | "sendFault"
    >,
  };
}
