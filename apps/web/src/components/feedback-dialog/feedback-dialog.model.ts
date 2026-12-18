import { useMutation, useQuery } from "@tanstack/react-query";
import { useCopy } from "@corbits/react-ui";
import { useState } from "react";
import { mayChangeWorkspace } from "../../api/auth.ts";
import { downloadDebugBundle, readDiagnostics } from "../../api/diagnostics.ts";
import {
  diagnosticLog,
  type DiagnosticLogSnapshot,
} from "../../lib/diagnostic-log.ts";
import {
  buildDiagnosticSummary,
  clientDetails,
  recentErrorCount,
  type DiagnosticsInput,
  type ServerRead,
} from "../../lib/diagnostics.ts";
import { downloadBlob } from "../../lib/download.ts";
import { ProductApiError } from "../../api/transport.ts";
import { keys } from "../../queries/keys.ts";
import type { Feedback } from "./feedback-dialog.types.ts";

function failed(cause: unknown): ServerRead {
  return {
    state: "failed",
    reason:
      cause instanceof ProductApiError
        ? `HTTP ${String(cause.response.status)}`
        : cause instanceof Error
          ? cause.message
          : String(cause),
  };
}

// What the window saw at the moment the form opened, so the details stay as they were reported.
type Opening = {
  openedAt: string;
  log: DiagnosticLogSnapshot;
  client: DiagnosticsInput["client"];
};

/**
 * The technical feedback form: opening it marks the time and reads the server's diagnostics afresh,
 * for the workspace or, given a project, for that project and its runs, which its debug bundle
 * adds every run's log and the project's export to.
 */
export function useFeedbackDialog(projectId?: string): Feedback {
  const [opening, setOpening] = useState<Opening | null>(null);
  const [open, setOpen] = useState(false);
  const [expected, setExpected] = useState("");
  const [happened, setHappened] = useState("");
  const [copyFailed, setCopyFailed] = useState(false);
  const { copied, copy } = useCopy();
  const environment = useCopy();
  const openedAt = opening?.openedAt ?? "";
  const read = useQuery({
    queryKey: keys.diagnostics(projectId ?? null, openedAt),
    queryFn: ({ signal }) => readDiagnostics(projectId, signal),
    enabled: opening !== null,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const server: ServerRead = read.isSuccess
    ? { state: "read", diagnostics: read.data }
    : read.isError
      ? failed(read.error)
      : { state: "reading" };
  const report = { openedAt, expected, happened };
  const input: DiagnosticsInput = {
    client: opening?.client ?? clientDetails(),
    server,
    log: opening?.log ?? diagnosticLog.snapshot(),
    report,
    ...(projectId === undefined ? {} : { projectId }),
  };
  // Built only while the form is open: the sidebars that hold it render far more often.
  const summary = open ? buildDiagnosticSummary(input) : "";
  const change = useQuery({
    queryKey: keys.workspaceChange,
    queryFn: ({ signal }) => mayChangeWorkspace(signal),
    enabled: open,
    staleTime: 60_000,
    retry: false,
    meta: { persist: false },
  });
  const bundle = useMutation({
    // What the interface saw, which the server cannot know itself.
    mutationFn: () =>
      downloadDebugBundle(projectId, {
        report,
        client: { client: input.client, log: input.log, summary },
      }),
    onSuccess: ({ archive, filename }) => downloadBlob(archive, filename),
  });

  const onOpenChange = (next: boolean) => {
    if (next) {
      setOpening({
        openedAt: new Date().toISOString(),
        log: diagnosticLog.snapshot(),
        client: clientDetails(),
      });
      setCopyFailed(false);
      bundle.reset();
    }
    setOpen(next);
  };

  return {
    dialog: {
      open,
      onOpenChange,
      openedAt,
      expected,
      happened,
      onExpectedChange: setExpected,
      onHappenedChange: setHappened,
      summary,
      server: server.state,
      recentErrors: open ? recentErrorCount(input) : 0,
      copied,
      copyFailed,
      onCopy: () => {
        void (async () => {
          setCopyFailed(!(await copy(summary)));
        })();
      },
      bundling: bundle.isPending,
      bundleFailed: bundle.isError,
      bundleDenied: change.data === false,
      onDownload: () => bundle.mutate(),
    },
    environment: {
      copied: environment.copied,
      // Read afresh on each click, and copied even when the server cannot be read: what the window
      // knows is still worth pasting.
      onCopy: () => {
        void (async () => {
          const server = await readDiagnostics(projectId).then(
            (diagnostics): ServerRead => ({ state: "read", diagnostics }),
            failed,
          );
          await environment.copy(
            buildDiagnosticSummary({
              client: clientDetails(),
              server,
              log: diagnosticLog.snapshot(),
              ...(projectId === undefined ? {} : { projectId }),
            }),
          );
        })();
      },
    },
  };
}
