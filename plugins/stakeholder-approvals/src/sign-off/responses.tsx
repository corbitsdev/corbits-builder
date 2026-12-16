import { Button, Textarea } from "@corbits/react-ui";
import { Tooltip } from "@corbits/react-ui/ui/tooltip";
import { Download, Eye, EyeOff } from "lucide-react";
import type { ProjectDocuments } from "@corbits-builder/plugin-ui/screen";
import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import { ChoiceSegmentsOrList } from "@corbits-builder/plugin-ui/choice-segments";
import {
  ScreenCard,
  ScreenGroup,
} from "@corbits-builder/plugin-ui/screen-card";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { Suspense, useId, useState, type ReactNode } from "react";
import { reviewerVersion } from "../bundle.ts";
import { Fault, Note } from "../notes.tsx";
import { usePackageFiles, usePackages, type Packages } from "../resources.tsx";
import {
  applyRoundDecisions,
  type ReviewerOutcome,
  type Round,
  type RoundReviewer,
} from "../rounds.ts";
import styles from "../sign-off.module.css";
import { text } from "../text.ts";
import type { Decision } from "./schema.ts";
import { SKIPPED, SkipButton, type SignOffAnswer } from "./skip.tsx";

type Decision = typeof Decision.infer;
// What the person heard back from one reviewer, or that they skip them.
type Heard = Decision["choice"];

const HEARD: readonly Heard[] = ["approve", "feedback", "skip"];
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

// The deck the presenter filed for this version, as Files serves its index.html.
function Deck({
  documents,
  version,
  name,
}: {
  documents: ProjectDocuments;
  version: number;
  name: string;
}) {
  const served = usePackageFiles(documents, version);
  if (served.is === "failed") return <Fault>{served.fault}</Fault>;
  return (
    <PageFrame files={served.files} title={text.signOff.deckLabel(name)} />
  );
}

function ReviewerActions({
  name,
  deckId,
  deckOpen,
  canDownload,
  onToggleDeck,
  onDownload,
}: {
  name: string;
  deckId: string;
  deckOpen: boolean;
  canDownload: boolean;
  onToggleDeck: () => void;
  onDownload: () => void;
}) {
  const deckLabel = deckOpen
    ? text.signOff.hideDeckLabel(name)
    : text.signOff.viewDeckLabel(name);
  return (
    <span className={styles.rowActions}>
      <button
        type="button"
        className={styles.slidesToggle}
        aria-label={deckLabel}
        aria-pressed={deckOpen}
        aria-expanded={deckOpen}
        aria-controls={deckOpen ? deckId : undefined}
        onClick={onToggleDeck}
      >
        {deckOpen ? (
          <Eye size={14} aria-hidden="true" />
        ) : (
          <EyeOff size={14} aria-hidden="true" />
        )}
        {text.signOff.slides}
      </button>
      <Tooltip label={text.signOff.download}>
        <button
          type="button"
          className={styles.downloadButton}
          aria-label={text.signOff.downloadLabel(name)}
          disabled={!canDownload}
          onClick={onDownload}
        >
          <Download size={14} aria-hidden="true" />
        </button>
      </Tooltip>
    </span>
  );
}

type ReviewerRowProps = {
  reviewer: RoundReviewer;
  version: number;
  documents: ProjectDocuments;
  packages: Packages;
  heard: Heard | undefined;
  notes: string;
  onHeard: (heard: Heard) => void;
  onNotes: (notes: string) => void;
  onDownload: () => void;
};

// One row per reviewer: who they are, their package's actions, then what they said at the right edge.
// Under it, the open slides, then the note when they asked for changes.
function ReviewerRow({
  reviewer,
  version,
  documents,
  packages,
  heard,
  notes,
  onHeard,
  onNotes,
  onDownload,
}: ReviewerRowProps) {
  const [deckOpen, setDeckOpen] = useState(false);
  const field = useId();
  const deck = useId();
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
        <ReviewerActions
          name={reviewer.name}
          deckId={deck}
          deckOpen={deckOpen}
          canDownload={packages.bundles.has(version)}
          onToggleDeck={() => setDeckOpen(!deckOpen)}
          onDownload={onDownload}
        />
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
          <Suspense fallback={<Note>{text.signOff.readingDecks}</Note>}>
            <Deck
              documents={documents}
              version={version}
              name={reviewer.name}
            />
          </Suspense>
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

function ResponseActions({
  round,
  heard,
  decisions,
  submitting,
  faultNote,
  onSave,
  onSkip,
}: {
  round: Round;
  heard: ReadonlyMap<string, Heard>;
  decisions: Decision[] | undefined;
  submitting: boolean;
  faultNote: ReactNode;
  onSave: (sent: Decision[]) => void;
  onSkip: () => void;
}) {
  const hasFeedback = round.reviewers.some(
    (reviewer) => heardOf(heard, reviewer) === "feedback",
  );
  return (
    <ScreenActions note={faultNote} declines>
      <Button
        type="button"
        size="sm"
        disabled={submitting || decisions === undefined}
        onClick={() => {
          if (decisions !== undefined) onSave(decisions);
        }}
      >
        {hasFeedback ? text.signOff.sendChanges : text.signOff.proceed}
      </Button>
      <SkipButton
        label={text.signOff.skipSignOff}
        disabled={submitting}
        onSkip={onSkip}
      />
    </ScreenActions>
  );
}

type ResponsesProps = {
  title: string;
  round: Round;
  rounds: readonly Round[];
  documents: ProjectDocuments;
  onSubmit: (answer: SignOffAnswer) => Promise<void>;
  submitting: boolean;
  fault: string | undefined;
};

function ReviewerList({
  round,
  documents,
  packages,
  heard,
  notes,
  onHeard,
  onNotes,
  onDownload,
}: {
  round: Round;
  documents: ProjectDocuments;
  packages: Packages;
  heard: ReadonlyMap<string, Heard>;
  notes: ReadonlyMap<string, string>;
  onHeard: (reviewerId: string, said: Heard) => void;
  onNotes: (reviewerId: string, words: string) => void;
  onDownload: (reviewer: RoundReviewer, version: number) => void;
}) {
  return (
    <ul className={styles.reviewers}>
      {round.reviewers.map((reviewer) => {
        const version = reviewerVersion(
          reviewer,
          round.packageVersion,
          packages.bundles,
        );
        return (
          <ReviewerRow
            key={reviewer.id}
            reviewer={reviewer}
            version={version}
            documents={documents}
            packages={packages}
            heard={heardOf(heard, reviewer)}
            notes={notesOf(notes, reviewer)}
            onHeard={(said) => onHeard(reviewer.id, said)}
            onNotes={(words) => onNotes(reviewer.id, words)}
            onDownload={() => onDownload(reviewer, version)}
          />
        );
      })}
    </ul>
  );
}

// Card B: what each reviewer said, saved to project values when answered.
export function Responses({
  title,
  round,
  rounds,
  documents,
  onSubmit,
  submitting,
  fault,
}: ResponsesProps) {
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
    } catch {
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
    await onSubmit({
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
    <div className={styles.stage}>
      <div className={styles.responsesCard}>
        <ScreenCard
          title={title}
          hint={text.signOff.lead}
          actions={
            <ResponseActions
              round={round}
              heard={heard}
              decisions={decisions}
              submitting={submitting}
              faultNote={faultNote}
              onSave={(sent) => void save(sent)}
              onSkip={() => void onSubmit(SKIPPED)}
            />
          }
        >
          <ReviewerList
            round={round}
            documents={documents}
            packages={packages}
            heard={heard}
            notes={notes}
            onHeard={(id, said) => setHeard(new Map(heard).set(id, said))}
            onNotes={(id, words) => setNotes(new Map(notes).set(id, words))}
            onDownload={(reviewer, version) => void download(reviewer, version)}
          />
        </ScreenCard>
      </div>
    </div>
  );
}
