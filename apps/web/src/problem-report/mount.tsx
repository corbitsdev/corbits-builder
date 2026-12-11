import { InfoTooltip } from "@corbits/react-ui/ui/tooltip";
import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Button } from "../components.tsx";
import { wording } from "../config.ts";
import { queryClient } from "../queries/client.ts";
import {
  collectSummary,
  collectTrace,
  recordRouteAction,
  startErrorCapture,
} from "./collect.ts";
import styles from "./mount.module.css";
import { startShakeTrigger } from "./shake.ts";

const PROMPT_TOAST_ID = "problem-report-prompt";
const REVOKE_URL_DELAY_MS = 1000;
const TOAST_DURATION_MS = 8000;
const TRACE_TOAST_ID = "problem-report-trace";

function triggerJsonDownload(payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().replaceAll(":", "-").slice(0, 19);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `builder-trace-${stamp}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Defer revocation so the browser finishes reading the blob stream.
  window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_URL_DELAY_MS);
}

async function copySummary(projectId: string | null): Promise<void> {
  try {
    // Call clipboard.writeText synchronously before any await to preserve the user gesture.
    const summary = collectSummary(queryClient, projectId);
    await navigator.clipboard.writeText(summary);
    toast.success(wording.problemReport.copied);
  } catch {
    toast.error(wording.problemReport.copyFailed);
  }
}

async function downloadTrace(
  projectId: string | null,
  signal: AbortSignal,
): Promise<void> {
  toast.loading(wording.problemReport.downloading, { id: TRACE_TOAST_ID });
  try {
    const trace = await collectTrace(queryClient, projectId, signal);
    if (signal.aborted) return;
    triggerJsonDownload(trace);
    toast.success(wording.problemReport.downloaded, { id: TRACE_TOAST_ID });
  } catch {
    if (signal.aborted) return;
    toast.error(wording.problemReport.downloadFailed, { id: TRACE_TOAST_ID });
  }
}

export function ProblemReportListener({
  projectId,
}: {
  projectId: string | null;
}) {
  const projectIdRef = useRef(projectId);
  useEffect(() => {
    projectIdRef.current = projectId;
    if (typeof window !== "undefined") {
      recordRouteAction(window.location.pathname);
    }
  }, [projectId]);

  useEffect(() => {
    const controller = new AbortController();
    const stopErrors = startErrorCapture(queryClient);
    const stopShake = startShakeTrigger(() => {
      toast.custom(
        (id) => (
          <div className={styles.card} data-slot="problem-report-toast">
            <div className={styles.header}>
              <div className={styles.titleRow}>
                <span className={styles.title}>
                  {wording.problemReport.title}
                </span>
                <InfoTooltip
                  label={wording.problemReport.hint}
                  triggerLabel={wording.problemReport.about}
                />
              </div>
              <button
                type="button"
                className={styles.close}
                aria-label={wording.problemReport.dismiss}
                onClick={() => toast.dismiss(id)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            <div className={styles.actions}>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  toast.dismiss(id);
                  void copySummary(projectIdRef.current);
                }}
              >
                {wording.problemReport.copySummary}
              </Button>
              {projectIdRef.current !== null && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    toast.dismiss(id);
                    void downloadTrace(projectIdRef.current, controller.signal);
                  }}
                >
                  {wording.problemReport.downloadTrace}
                </Button>
              )}
            </div>
          </div>
        ),
        { id: PROMPT_TOAST_ID, duration: TOAST_DURATION_MS },
      );
    });
    return () => {
      controller.abort();
      stopShake();
      stopErrors();
      toast.dismiss(PROMPT_TOAST_ID);
      toast.dismiss(TRACE_TOAST_ID);
    };
  }, []);

  return null;
}
