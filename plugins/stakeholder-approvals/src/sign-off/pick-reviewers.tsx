import { Button, Input } from "@corbits/react-ui";
import { ChoiceRow } from "@corbits-builder/plugin-ui/choice-row";
import type { ProjectDocuments } from "@corbits-builder/plugin-ui/screen";
import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import { ScreenCard } from "@corbits-builder/plugin-ui/screen-card";
import { useComposerBridge } from "@corbits-builder/plugin-ui/composer-bridge";
import { type } from "arktype";
import { Plus, X } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type RefObject } from "react";
import { packageReviewers, reviewerKey, savedAsInput } from "../bundle.ts";
import { Fault } from "../notes.tsx";
import {
  clearFailedPackage,
  PACKAGE_KIND,
  usePackages,
} from "../resources.tsx";
import {
  ReviewerInput,
  type ReviewerInput as ReviewerInputValue,
  type WorkspaceReviewer,
} from "../rounds.ts";
import styles from "../sign-off.module.css";
import { text } from "../text.ts";
import { SKIPPED, SkipButton, type SignOffAnswer } from "./skip.tsx";

type PickReviewersProps = {
  documents: ProjectDocuments;
  saved: readonly WorkspaceReviewer[];
  named: readonly ReviewerInputValue[];
  onStartRound?:
    | ((
        packageVersion: number,
        reviewers: readonly ReviewerInputValue[],
      ) => Promise<void>)
    | undefined;
  onSubmit: (answer: SignOffAnswer) => Promise<void>;
  submitting: boolean;
  fault: string | undefined;
};

type ReviewerChoicesProps = {
  offered: readonly ReviewerInputValue[];
  picked: ReadonlySet<string>;
  /** Those added on this screen, which can be taken off it again. */
  removable: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onRemove: (key: string) => void;
};

type AddReviewerFormProps = {
  nameRef: RefObject<HTMLInputElement | null>;
  hasOffered: boolean;
  disabled: boolean;
  onAdd: (reviewer: ReviewerInputValue) => void;
};

function mergeReviewers(
  first: readonly ReviewerInputValue[],
  rest: readonly ReviewerInputValue[],
): ReviewerInputValue[] {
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

function buildReviewer(
  name: string,
  persona: string,
  email: string,
): ReviewerInputValue | null {
  const trimmedEmail = email.trim();
  const candidate =
    trimmedEmail === ""
      ? { name: name.trim(), persona: persona.trim() }
      : { name: name.trim(), persona: persona.trim(), email: trimmedEmail };
  const checked = ReviewerInput(candidate);
  return checked instanceof type.errors ? null : checked;
}

function reviewerDescription(reviewer: ReviewerInputValue): string {
  if (reviewer.email === undefined) return reviewer.persona;
  return `${reviewer.persona} · ${reviewer.email}`;
}

function ReviewerChoices({
  offered,
  picked,
  removable,
  onToggle,
  onRemove,
}: ReviewerChoicesProps) {
  return (
    <div
      className={styles.choices}
      role="group"
      aria-label={text.signOff.pickHeading}
    >
      {offered.map((reviewer) => {
        const key = reviewerKey(reviewer);
        return (
          <ChoiceRow
            key={key}
            type="checkbox"
            checked={picked.has(key)}
            onChange={() => onToggle(key)}
            label={reviewer.name}
            description={reviewerDescription(reviewer)}
            end={
              removable.has(key) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={styles.remove}
                  aria-label={text.signOff.removeLabel(reviewer.name)}
                  onClick={() => onRemove(key)}
                >
                  <X size={14} aria-hidden="true" />
                </Button>
              )
            }
          />
        );
      })}
    </div>
  );
}

function AddReviewerForm({
  nameRef,
  hasOffered,
  disabled,
  onAdd,
}: AddReviewerFormProps) {
  const id = useId();
  const [name, setName] = useState("");
  const [persona, setPersona] = useState("");
  const [email, setEmail] = useState("");

  const candidate = buildReviewer(name, persona, email);
  const handleAdd = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || candidate === null) return;
    onAdd(candidate);
    setName("");
    setPersona("");
    setEmail("");
    nameRef.current?.focus();
  };

  return (
    <form
      className={styles.addForm}
      data-slot="add-reviewer-form"
      onSubmit={handleAdd}
    >
      {hasOffered && (
        <p className={styles.addHeading}>{text.signOff.addAnother}</p>
      )}
      <div className={styles.addFields}>
        <div className={styles.addField}>
          <label htmlFor={`${id}-name`} className={styles.label}>
            {text.signOff.nameField}
          </label>
          <Input
            ref={nameRef}
            id={`${id}-name`}
            name="reviewer-name"
            value={name}
            placeholder={text.signOff.namePlaceholder}
            disabled={disabled}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className={styles.addField}>
          <label htmlFor={`${id}-persona`} className={styles.label}>
            {text.signOff.personaField}
          </label>
          <Input
            id={`${id}-persona`}
            name="reviewer-persona"
            value={persona}
            placeholder={text.signOff.personaPlaceholder}
            disabled={disabled}
            autoComplete="off"
            onChange={(event) => setPersona(event.target.value)}
          />
        </div>
        <div className={styles.addField}>
          <label htmlFor={`${id}-email`} className={styles.label}>
            {text.signOff.emailField}
          </label>
          <Input
            id={`${id}-email`}
            name="reviewer-email"
            type="email"
            value={email}
            placeholder={text.signOff.emailPlaceholder}
            disabled={disabled}
            autoComplete="off"
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          disabled={disabled || candidate === null}
        >
          <Plus size={14} aria-hidden="true" />
          {text.signOff.addReviewer}
        </Button>
      </div>
    </form>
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
  const [added, setAdded] = useState<readonly ReviewerInputValue[]>([]);
  const baseOffered = mergeReviewers(initial, saved.map(savedAsInput));
  const offered = mergeReviewers(baseOffered, added);
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(initial.map(reviewerKey)),
  );
  const [localFault, setLocalFault] = useState<string | null>(null);
  const [, setRetryCount] = useState(0);
  const nameRef = useRef<HTMLInputElement>(null);
  useComposerBridge({
    placeholder:
      offered.length === 0
        ? text.signOff.emptyPlaceholder
        : text.signOff.nameSomeone,
  });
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
  const addReviewer = (reviewer: ReviewerInputValue) => {
    const key = reviewerKey(reviewer);
    setAdded((prev) => mergeReviewers(prev, [reviewer]));
    setPicked((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };
  // Focus goes where the person would put the name right, since the button they pressed is gone.
  const removeReviewer = (key: string) => {
    setAdded((prev) => prev.filter((each) => reviewerKey(each) !== key));
    setPicked((prev) => new Set([...prev].filter((each) => each !== key)));
    nameRef.current?.focus();
  };
  const go = async () => {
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
  // What the person added comes after what the project already offered.
  const removable = new Set(offered.slice(baseOffered.length).map(reviewerKey));

  return (
    <ScreenCard
      title={text.signOff.pickHeading}
      hint={
        offered.length === 0
          ? text.signOff.emptyReviewersHint
          : text.signOff.pickLead
      }
      actions={
        <ScreenActions
          note={shownFault === undefined ? null : <Fault>{shownFault}</Fault>}
          declines
        >
          <Button
            type="button"
            size="sm"
            disabled={submitting || chosen.length === 0}
            onClick={() => void go()}
          >
            {packageVersion === undefined
              ? text.signOff.generate
              : text.signOff.start}
          </Button>
          <SkipButton
            disabled={submitting}
            onSkip={() => void onSubmit(SKIPPED)}
          />
        </ScreenActions>
      }
    >
      <div className={styles.pickList}>
        {offered.length > 0 && (
          <ReviewerChoices
            offered={offered}
            picked={picked}
            removable={removable}
            onToggle={toggle}
            onRemove={removeReviewer}
          />
        )}
        <AddReviewerForm
          nameRef={nameRef}
          hasOffered={offered.length > 0}
          disabled={submitting}
          onAdd={addReviewer}
        />
      </div>
    </ScreenCard>
  );
}
