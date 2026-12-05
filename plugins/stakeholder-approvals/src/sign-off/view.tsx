import { Button, Textarea } from "@corbits/react-ui";
import { Tooltip } from "@corbits/react-ui/ui/tooltip";
import { Download, Eye, EyeOff } from "lucide-react";
import type {
  ProjectDocuments,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import {
  ScreenActions,
  usePromptPlaceholder,
} from "@corbits-builder/plugin-ui/screen-actions";
import { ChoiceSegmentsOrList } from "@corbits-builder/plugin-ui/choice-segments";
import {
  ScreenCard,
  ScreenGroup,
  ScreenSettled,
} from "@corbits-builder/plugin-ui/screen-card";
import { Suspense, useId, useMemo, useState, type ReactNode } from "react";
import {
  packageReviewers,
  reviewerKey,
  reviewerVersion,
  savedAsInput,
} from "../bundle.ts";
import { Fault, Note } from "../notes.tsx";
import { SlidesView } from "../preview.tsx";
import { slideTotal } from "../slides.tsx";
import {
  PACKAGE_KIND,
  usePackages,
  type Packages,
  type Resources,
} from "../resources.tsx";
import {
  applyRoundDecisions,
  openRound,
  type ReviewerInput,
  type ReviewerOutcome,
  type Round,
  type RoundReviewer,
  type WorkspaceReviewer,
} from "../rounds.ts";
import styles from "../sign-off.module.css";
import { text } from "../text.ts";
import signOff, { chose } from "./definition.ts";
import type { Decision, Input, Output } from "./schema.ts";

type Decision = typeof Decision.infer;
type Answer = typeof Output.infer;
// What the person heard back from one reviewer, or that they skip them.
type Heard = Decision["choice"];
type Prepared = ReturnType<NonNullable<typeof signOff.fromProject>>;
type Props = ScreenViewProps<typeof Input.infer, Answer, Prepared, Resources>;
type Submit = (output: Answer) => Promise<void>;

const HEARD: readonly Heard[] = ["approve", "feedback", "skip"];
const SKIPPED: Answer = { chose: "skip" };

const DECISIONS = HEARD.map((id) => ({ id, label: text.signOff.choices[id] }));

// What the round already records, read back as the card's choice.
const RECORDED: Record<ReviewerOutcome, Heard> = {
  approve: "approve",
  request_changes: "feedback",
};

// The browser saves the file; its object URL is released once the click has taken it.
function saveFile(file: File) {
  const href = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = href;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href));
}

// The person's pick in this session, else the decision the round already records.
function heardOf(
  picks: ReadonlyMap<string, Heard>,
  reviewer: RoundReviewer,
): Heard | undefined {
  const picked = picks.get(reviewer.id);
  if (picked !== undefined) return picked;
  return reviewer.decision === undefined
    ? undefined
    : RECORDED[reviewer.decision.outcome];
}

// The notes typed in this session, else the note the round already records.
function notesOf(notes: ReadonlyMap<string, string>, reviewer: RoundReviewer) {
  return notes.get(reviewer.id) ?? reviewer.decision?.note ?? "";
}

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

// Nothing is sent until the person chose for every reviewer, so no one is skipped unasked.
function decisionsOf(
  reviewers: readonly RoundReviewer[],
  picks: ReadonlyMap<string, Heard>,
  notes: ReadonlyMap<string, string>,
): Decision[] | undefined {
  const decisions: Decision[] = [];
  for (const reviewer of reviewers) {
    const heard = heardOf(picks, reviewer);
    if (heard === undefined) return undefined;
    const decision: Decision = {
      reviewerId: reviewer.id,
      name: reviewer.name,
      persona: reviewer.persona,
      choice: heard,
    };
    const trimmed = notesOf(notes, reviewer).trim();
    if (heard === "feedback" && trimmed !== "") decision.notes = trimmed;
    decisions.push(decision);
  }
  return decisions;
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

// Card A: who signs off, or skip. Before a package is filed the answer names them for the
// presenter; once one is, it starts a round for it.
function PickReviewers({
  documents,
  saved,
  named,
  act,
  submit,
  submitting,
  fault,
}: {
  documents: ProjectDocuments;
  saved: readonly WorkspaceReviewer[];
  named: readonly ReviewerInput[];
  act: Props["act"];
  submit: Submit;
  submitting: boolean;
  fault: string | undefined;
}) {
  const packages = usePackages(documents);
  const packaged =
    packages.is === "read" ? packageReviewers(packages.bundles, saved) : [];
  const initial = mergeReviewers(named, packaged);
  const offered = mergeReviewers(initial, saved.map(savedAsInput));
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(initial.map(reviewerKey)),
  );
  const [localFault, setLocalFault] = useState<string | null>(null);
  if (packages.is === "failed")
    return (
      <ScreenCard title={text.signOff.pickHeading}>
        <Fault>{packages.fault}</Fault>
      </ScreenCard>
    );

  const packageVersion = documents.list.find(
    (item) => item.kind === PACKAGE_KIND,
  )?.version;
  const chosen = offered.filter((reviewer) =>
    picked.has(reviewerKey(reviewer)),
  );

  const toggle = (key: string) => {
    const next = new Set(picked);
    if (!next.delete(key)) next.add(key);
    setPicked(next);
  };

  const go = async () => {
    if (chosen.length === 0) return submit(SKIPPED);
    if (packageVersion === undefined)
      return submit({ chose: "reviewers", reviewers: chosen });
    if (act === undefined) {
      setLocalFault(text.signOff.startFailed);
      return;
    }
    setLocalFault(null);
    await act("start-round", { packageVersion, reviewers: chosen });
  };

  const actionLabel =
    chosen.length === 0
      ? text.signOff.skip
      : packageVersion === undefined
        ? text.signOff.generate
        : text.signOff.start;

  // A fault is about the action, so it stands with it, in the fault's own colour.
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
            {actionLabel}
          </Button>
        </ScreenActions>
      }
    >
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
              onPick={() => toggle(key)}
            />
          );
        })}
      </div>
    </ScreenCard>
  );
}

// One row per reviewer: who they are, their package's actions, then what they said at the right edge.
// Under it, the open slides, then the note when they asked for changes.
function ReviewerRow({
  reviewer,
  version,
  packages,
  heard,
  notes,
  onHeard,
  onNotes,
  onDownload,
}: {
  reviewer: RoundReviewer;
  version: number;
  packages: Packages;
  heard: Heard | undefined;
  notes: string;
  onHeard: (heard: Heard) => void;
  onNotes: (notes: string) => void;
  onDownload: () => void;
}) {
  const [deckOpen, setDeckOpen] = useState(false);
  const field = useId();
  const deck = useId();
  const deckLabel = deckOpen
    ? text.signOff.hideDeckLabel(reviewer.name)
    : text.signOff.viewDeckLabel(reviewer.name);
  const deckIcon = deckOpen ? (
    <Eye size={14} aria-hidden="true" />
  ) : (
    <EyeOff size={14} aria-hidden="true" />
  );
  const bundle =
    packages.is === "read" ? packages.bundles.get(version) : undefined;
  const total = useMemo(
    () => (bundle === undefined ? undefined : slideTotal(bundle.deck)),
    [bundle],
  );
  const mark = (picked: string) => {
    const said = HEARD.find((each) => each === picked);
    if (said !== undefined) onHeard(said);
  };
  return (
    <li className={styles.reviewer}>
      <div className={styles.line}>
        <span className={styles.who}>
          <span className={styles.name} title={reviewer.name}>
            {reviewer.name}
          </span>
          <span className={styles.persona} title={reviewer.persona}>
            {reviewer.persona}
          </span>
        </span>
        <span className={styles.rowActions}>
          <button
            type="button"
            className={styles.slidesToggle}
            aria-label={deckLabel}
            aria-pressed={deckOpen}
            aria-expanded={deckOpen}
            aria-controls={deckOpen ? deck : undefined}
            onClick={() => setDeckOpen(!deckOpen)}
          >
            {deckIcon}
            {text.signOff.slides}
            {total !== undefined && (
              <span className={styles.slideTotal}>{total}</span>
            )}
          </button>
          <Tooltip label={text.signOff.download}>
            <button
              type="button"
              className={styles.downloadButton}
              aria-label={text.signOff.downloadLabel(reviewer.name)}
              disabled={packages.is !== "read"}
              onClick={onDownload}
            >
              <Download size={14} aria-hidden="true" />
            </button>
          </Tooltip>
        </span>
        <ChoiceSegmentsOrList
          label={text.signOff.decisionLabel(reviewer.name)}
          options={DECISIONS}
          choice={heard ?? null}
          onChoose={mark}
          unset={text.signOff.notMarked}
        />
      </div>
      {deckOpen && (
        <div id={deck} className={styles.deck}>
          {packages.is === "failed" ? (
            <Fault>{packages.fault}</Fault>
          ) : bundle === undefined ? (
            <Note>{text.signOff.noDeck}</Note>
          ) : (
            <section aria-label={text.signOff.deckLabel(reviewer.name)}>
              <SlidesView deck={bundle.deck} />
            </section>
          )}
        </div>
      )}
      {heard === "feedback" && (
        <ScreenGroup>
          <label htmlFor={field} className={styles.label}>
            {text.signOff.notesField}
          </label>
          <Textarea
            id={field}
            className={styles.notes}
            rows={2}
            value={notes}
            onChange={(event) => onNotes(event.target.value)}
          />
        </ScreenGroup>
      )}
    </li>
  );
}

// Card B: what each reviewer said, saved to project values when answered.
function Responses({
  title,
  round,
  rounds,
  documents,
  submit,
  submitting,
  fault,
}: {
  title: string;
  round: Round;
  rounds: readonly Round[];
  documents: ProjectDocuments;
  submit: Submit;
  submitting: boolean;
  fault: string | undefined;
}) {
  const packages = usePackages(documents, round);
  const [heard, setHeard] = useState<ReadonlyMap<string, Heard>>(new Map());
  const [notes, setNotes] = useState<ReadonlyMap<string, string>>(new Map());
  const [downloadFault, setDownloadFault] = useState<string | null>(null);

  const download = async (reviewer: RoundReviewer, version: number) => {
    setDownloadFault(null);
    try {
      saveFile(
        await documents.packageZip(version, {
          name: reviewer.name,
          persona: reviewer.persona,
        }),
      );
    } catch (cause) {
      console.error(text.signOff.downloadFailed, cause);
      setDownloadFault(text.signOff.downloadFailed);
    }
  };

  const decisions = decisionsOf(round.reviewers, heard, notes);

  const save = async (sent: Decision[]) => {
    setDownloadFault(null);
    const updated = applyRoundDecisions(
      rounds,
      round.id,
      sent,
      new Date().toISOString(),
    );
    await submit({
      roundId: round.id,
      packageVersion: round.packageVersion,
      reviewers: sent,
      rounds: updated,
    });
  };

  const shownFault = downloadFault ?? fault;
  const faultNote: ReactNode =
    shownFault === undefined ? null : <Fault>{shownFault}</Fault>;
  return (
    <ScreenCard
      title={title}
      hint={text.signOff.lead}
      actions={
        <ScreenActions note={faultNote} declines>
          <Button
            type="button"
            size="sm"
            disabled={submitting || decisions === undefined}
            onClick={() => {
              if (decisions !== undefined) void save(decisions);
            }}
          >
            {round.reviewers.some(
              (reviewer) => heardOf(heard, reviewer) === "feedback",
            )
              ? text.signOff.sendChanges
              : text.signOff.proceed}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={submitting}
            onClick={() => void submit(SKIPPED)}
          >
            {text.signOff.skipSignOff}
          </Button>
        </ScreenActions>
      }
    >
      <ul className={styles.reviewers}>
        {round.reviewers.map((reviewer) => {
          const version =
            packages.is === "read"
              ? reviewerVersion(
                  reviewer,
                  round.packageVersion,
                  packages.bundles,
                )
              : round.packageVersion;
          return (
            <ReviewerRow
              key={reviewer.id}
              reviewer={reviewer}
              version={version}
              packages={packages}
              heard={heardOf(heard, reviewer)}
              notes={notesOf(notes, reviewer)}
              onHeard={(said) =>
                setHeard(new Map(heard).set(reviewer.id, said))
              }
              onNotes={(words) =>
                setNotes(new Map(notes).set(reviewer.id, words))
              }
              onDownload={() => void download(reviewer, version)}
            />
          );
        })}
      </ul>
    </ScreenCard>
  );
}

export function SignOffScreen({
  prepared: { data, resources },
  act,
  submit,
  submitting,
  fault,
  answer,
}: Props) {
  const round = answer === undefined ? openRound(data.rounds) : undefined;
  usePromptPlaceholder(
    answer !== undefined
      ? undefined
      : round !== undefined
        ? text.signOff.describeChanges
        : text.signOff.nameSomeone,
  );
  if (answer !== undefined)
    return (
      <ScreenSettled asked={text.signOff.answered} answer={chose(answer)} />
    );
  if (round === undefined)
    return (
      <Suspense
        fallback={
          <ScreenCard title={text.signOff.pickHeading}>
            <Note role="status">{text.round.loading}</Note>
          </ScreenCard>
        }
      >
        <PickReviewers
          documents={resources.documents}
          saved={data.workspaceReviewers}
          named={data.reviewers ?? []}
          act={act}
          submit={submit}
          submitting={submitting}
          fault={fault}
        />
      </Suspense>
    );
  const [only, ...others] = round.reviewers;
  const title =
    only !== undefined && others.length === 0
      ? text.signOff.ready(only.name)
      : text.signOff.heading;
  return (
    <Suspense
      fallback={
        <ScreenCard title={title} hint={text.signOff.lead}>
          <Note role="status">{text.signOff.readingDecks}</Note>
        </ScreenCard>
      }
    >
      <Responses
        title={title}
        round={round}
        rounds={data.rounds}
        documents={resources.documents}
        submit={submit}
        submitting={submitting}
        fault={fault}
      />
    </Suspense>
  );
}

export default SignOffScreen;
