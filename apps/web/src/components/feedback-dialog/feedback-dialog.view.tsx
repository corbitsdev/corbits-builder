import { useId } from "react";
import { Check, Copy, Download, ShieldCheck } from "lucide-react";
import { Textarea } from "@corbits/react-ui";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFieldLabel,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import { InfoTooltip } from "@corbits-builder/plugin-ui/tooltip";
import { wording } from "../../config.ts";
import {
  Banner,
  Button,
  Field,
  FieldLine,
  InlineNote,
  QuietState,
} from "../primitives.tsx";
import type { FeedbackDialogViewProps } from "./feedback-dialog.types.ts";
import styles from "./feedback-dialog.module.css";

export type { FeedbackDialogViewProps } from "./feedback-dialog.types.ts";

const copy = wording.feedback;

/** The technical feedback form: what the person expected and saw, the details, and the debug bundle. */
export function FeedbackDialogView({
  open,
  onOpenChange,
  openedAt,
  expected,
  happened,
  onExpectedChange,
  onHappenedChange,
  summary,
  server,
  recentErrors,
  copied,
  copyFailed,
  onCopy,
  bundling,
  bundleFailed,
  bundleDenied,
  onDownload,
}: FeedbackDialogViewProps) {
  const id = useId();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.open}</DialogTitle>
          <DialogDescription>{copy.lead}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Field>
            <DialogFieldLabel htmlFor={`${id}-expected`}>
              {copy.expected}
            </DialogFieldLabel>
            <Textarea
              id={`${id}-expected`}
              rows={2}
              autoResize
              maxHeight={160}
              placeholder={copy.expectedPlaceholder}
              value={expected}
              onChange={(event) => onExpectedChange(event.target.value)}
            />
          </Field>
          <Field>
            <DialogFieldLabel htmlFor={`${id}-happened`}>
              {copy.happened}
            </DialogFieldLabel>
            <Textarea
              id={`${id}-happened`}
              rows={2}
              autoResize
              maxHeight={160}
              placeholder={copy.happenedPlaceholder}
              value={happened}
              onChange={(event) => onHappenedChange(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLine>
              <DialogFieldLabel htmlFor={`${id}-details`}>
                {copy.details}{" "}
                <InfoTooltip
                  label={copy.detailsTip}
                  triggerLabel={copy.details}
                />
              </DialogFieldLabel>
              <InlineNote as="span">
                <time dateTime={openedAt}>
                  {copy.openedAt(new Date(openedAt).toLocaleTimeString())}
                </time>
              </InlineNote>
            </FieldLine>
            <pre
              id={`${id}-details`}
              className={styles.details}
              tabIndex={0}
              aria-busy={server === "reading"}
            >
              {summary}
            </pre>
            {server === "reading" ? (
              <InlineNote>{copy.reading}</InlineNote>
            ) : server === "failed" ? (
              <QuietState tone="error">{copy.readFailed}</QuietState>
            ) : recentErrors > 0 ? (
              <InlineNote>{copy.recentErrors(recentErrors)}</InlineNote>
            ) : null}
            {copyFailed ? (
              <span role="alert">
                <QuietState tone="error">{copy.copyFailed}</QuietState>
              </span>
            ) : null}
          </Field>
          <Field>
            <Banner tone="okay" icon={ShieldCheck} title={copy.bundleNote} />
            {bundleDenied ? <InlineNote>{copy.bundleDenied}</InlineNote> : null}
            {bundleFailed ? (
              <span role="alert">
                <QuietState tone="error">{copy.bundleFailed}</QuietState>
              </span>
            ) : null}
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onCopy}>
            {copied ? (
              <Check aria-hidden="true" />
            ) : (
              <Copy aria-hidden="true" />
            )}
            <span>{copied ? copy.copied : copy.copy}</span>
          </Button>
          <Button
            variant="outline"
            loading={bundling}
            // The bundle is made by the server, so it cannot be made while the server is unreadable.
            disabled={server === "failed" || bundleDenied}
            onClick={onDownload}
          >
            {bundling ? null : <Download aria-hidden="true" />}
            <span>{copy.bundle}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
