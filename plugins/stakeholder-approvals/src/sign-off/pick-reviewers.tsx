import { Button } from "@corbits/react-ui";
import type { ProjectDocuments } from "@corbits-builder/plugin-ui/screen";
import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import { ScreenCard } from "@corbits-builder/plugin-ui/screen-card";
import { useState, type ReactNode } from "react";
import { packageReviewers, reviewerKey, savedAsInput } from "../bundle.ts";
import { Fault } from "../notes.tsx";
import {
  clearFailedPackage,
  PACKAGE_KIND,
  usePackages,
} from "../resources.tsx";
import type { ReviewerInput, WorkspaceReviewer } from "../rounds.ts";
import styles from "../sign-off.module.css";
import { text } from "../text.ts";
import { SKIPPED, SkipButton, type SignOffAnswer } from "./skip.tsx";

function mergeReviewers(
  first: readonly ReviewerInput[],
  rest: readonly ReviewerInput[],
): ReviewerInput[] {
  const seen = new Set(first.map(reviewerKey));
  return [
    ...first,
    ...rest.filter((reviewer) => {
      const key = reviewerKey(reviewer);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  ];
}

function Choice({
  checked,
  label,
  description,
  onPick,
}: {
  checked: boolean;
  label: string;
  description?: string;
  onPick: () => void;
}) {
  return (
    <label className={styles.choice}>
      <span className={styles.mark}>
        <input type="checkbox" checked={checked} onChange={onPick} />
        <span className={styles.tick} aria-hidden="true" />
      </span>
      <span className={styles.choiceText}>
        <span className={styles.choiceLabel}>{label}</span>
        {description !== undefined && (
          <span className={styles.choiceDescription}>{description}</span>
        )}
      </span>
    </label>
  );
}

function actionLabelFor(
  chosenCount: number,
  packageVersion: number | undefined,
) {
  if (chosenCount === 0) return text.signOff.skip;
  return packageVersion === undefined
    ? text.signOff.generate
    : text.signOff.start;
}

type PickReviewersProps = {
  documents: ProjectDocuments;
  saved: readonly WorkspaceReviewer[];
  named: readonly ReviewerInput[];
  onStartRound?:
    | ((
        packageVersion: number,
        reviewers: readonly ReviewerInput[],
      ) => Promise<void>)
    | undefined;
  onSubmit: (answer: SignOffAnswer) => Promise<void>;
  submitting: boolean;
  fault: string | undefined;
};

function ReviewerChoices({
  offered,
  picked,
  onToggle,
}: {
  offered: readonly ReviewerInput[];
  picked: ReadonlySet<string>;
  onToggle: (key: string) => void;
}) {
  return (
    <div
      className={styles.choices}
      role="group"
      aria-label={text.signOff.pickHeading}
    >
      {offered.map((reviewer) => {
        const key = reviewerKey(reviewer);
        return (
          <Choice
            key={key}
            checked={picked.has(key)}
            label={reviewer.name}
            description={reviewer.persona}
            onPick={() => onToggle(key)}
          />
        );
      })}
    </div>
  );
}

// Card A: who signs off, or skip. Before a package is filed the answer names them for the
// presenter; once one is, it starts a round for it.
export function PickReviewers({
  documents,
  saved,
  named,
  onStartRound,
  onSubmit,
  submitting,
  fault,
}: PickReviewersProps) {
  const packages = usePackages(documents);
  const filedVersion = documents.list.find(
    (item) => item.kind === PACKAGE_KIND,
  )?.version;
  const packaged = packageReviewers(packages.bundles, saved);
  const initial = mergeReviewers(named, packaged);
  const offered = mergeReviewers(initial, saved.map(savedAsInput));
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(initial.map(reviewerKey)),
  );
  const [localFault, setLocalFault] = useState<string | null>(null);
  const [, setRetryCount] = useState(0);
  if (filedVersion !== undefined && !packages.bundles.has(filedVersion)) {
    const loadFault =
      packages.failures.get(filedVersion) ?? text.signOff.decksFailed;
    const retry = () => {
      clearFailedPackage(documents.packageZip, filedVersion);
      setRetryCount((count) => count + 1);
    };
    return (
      <ScreenCard
        title={text.signOff.pickHeading}
        actions={
          <ScreenActions
            note={fault === undefined ? null : <Fault>{fault}</Fault>}
            declines
          >
            <Button
              type="button"
              size="sm"
              disabled={submitting}
              onClick={retry}
            >
              {text.signOff.retry}
            </Button>
            <SkipButton
              disabled={submitting}
              onSkip={() => void onSubmit(SKIPPED)}
            />
          </ScreenActions>
        }
      >
        <Fault>{loadFault}</Fault>
      </ScreenCard>
    );
  }

  const packageVersion =
    filedVersion !== undefined && packages.bundles.has(filedVersion)
      ? filedVersion
      : undefined;
  const chosen = offered.filter((reviewer) =>
    picked.has(reviewerKey(reviewer)),
  );
  const toggle = (key: string) => {
    const next = new Set(picked);
    if (!next.delete(key)) next.add(key);
    setPicked(next);
  };
  const go = async () => {
    if (chosen.length === 0) return onSubmit(SKIPPED);
    if (packageVersion === undefined)
      return onSubmit({ chose: "reviewers", reviewers: chosen });
    if (onStartRound === undefined) {
      setLocalFault(text.signOff.startFailed);
      return;
    }
    setLocalFault(null);
    await onStartRound(packageVersion, chosen);
  };
  const shownFault = localFault ?? fault;
  const faultNote: ReactNode =
    shownFault === undefined ? null : <Fault>{shownFault}</Fault>;

  return (
    <ScreenCard
      title={text.signOff.pickHeading}
      actions={
        <ScreenActions note={faultNote}>
          <Button
            type="button"
            size="sm"
            disabled={submitting}
            onClick={() => void go()}
          >
            {actionLabelFor(chosen.length, packageVersion)}
          </Button>
        </ScreenActions>
      }
    >
      <ReviewerChoices offered={offered} picked={picked} onToggle={toggle} />
    </ScreenCard>
  );
}
