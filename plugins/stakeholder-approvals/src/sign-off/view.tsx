import { Button, Input as TextInput } from "@corbits/react-ui";
import type {
  ApprovalReviewer,
  ApprovalRound,
  ApprovalRoundList,
  RecordReviewerDecision,
  ReviewerInput,
  ReviewerOutcome,
  WorkspaceReviewer,
} from "@corbits-builder/schemas/approval-round";
import {
  ReviewFault,
  type ProjectDocuments,
  type Reviews,
  type ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import {
  ScreenActions,
  usePromptPlaceholder,
} from "@corbits-builder/plugin-ui/screen-actions";
import {
  ScreenCard,
  ScreenSettled,
} from "@corbits-builder/plugin-ui/screen-card";
import { useId, useState, type ReactNode } from "react";
import { packageReviewers, reviewerKey, reviewerVersion } from "../bundle.ts";
import { Fault, Note } from "../notes.tsx";
import { SlidesView } from "../preview.tsx";
import {
  PACKAGE_KIND,
  usePackages,
  useListed,
  type Packages,
  type Resources,
} from "../resources.tsx";
import styles from "../sign-off.module.css";
import { text } from "../text.ts";
import { chose } from "./definition.ts";
import type { Decision, Input, Output } from "./schema.ts";

type Decision = typeof Decision.infer;
type Answer = typeof Output.infer;
// What the person heard back from one reviewer, or that they skip them.
type Heard = Decision["choice"];
// A skip records nothing on the round.
type Recordable = Exclude<Heard, "skip">;
// The reviewers named in words.
type Prepared = { reviewers: readonly ReviewerInput[] | undefined };
type Submit = (output: Answer) => Promise<void>;

type Props = ScreenViewProps<typeof Input.infer, Answer, Prepared, Resources>;

// The hub dates every round; the person does not pick how long it stays open.
const EXPIRY = "7d";

const HEARD: readonly Heard[] = ["approve", "feedback", "skip"];

// Request changes is the hub's request_changes.
const OUTCOMES: Record<Recordable, ReviewerOutcome> = {
  approve: "approve",
  feedback: "request_changes",
};

// What the round already records, read back as the card's choice; a comment is not an approval.
const RECORDED: Record<ReviewerOutcome, Heard> = {
  approve: "approve",
  request_changes: "feedback",
  comment: "feedback",
};

type Toggle = { words: string; label: (name: string) => string };

const VIEW_DECK: Toggle = {
  words: text.signOff.viewDeck,
  label: text.signOff.viewDeckLabel,
};
const HIDE_DECK: Toggle = {
  words: text.signOff.hideDeck,
  label: text.signOff.hideDeckLabel,
};

const NONE: readonly WorkspaceReviewer[] = [];
const NO_NAMES: readonly ReviewerInput[] = [];

// The newest round while it is open, decided or not: only this screen's answer finishes it.
function openRound(listed: ApprovalRoundList): ApprovalRound | undefined {
  const rounds = listed.rounds.toSorted((left, right) =>
    right.createdAt.localeCompare(left.createdAt),
  );
  const newest = rounds[0];
  if (newest === undefined || newest.status !== "open") return undefined;
  return newest;
}

function newestPackage(documents: ProjectDocuments): number | undefined {
  return documents.list.find((item) => item.kind === PACKAGE_KIND)?.version;
}

// The browser saves the file; its object URL is released once the click has taken it.
function saveFile(file: File) {
  const href = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = href;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href));
}

function faultOf(cause: unknown, fallback: string) {
  if (cause instanceof ReviewFault) return cause.message;
  console.error(fallback, cause);
  return fallback;
}

// The person's pick in this session, else the decision the round already records.
function heardOf(
  picks: ReadonlyMap<string, Heard>,
  reviewer: ApprovalReviewer,
): Heard | undefined {
  const picked = picks.get(reviewer.id);
  if (picked !== undefined) return picked;
  if (reviewer.decision === undefined) return undefined;
  return RECORDED[reviewer.decision.outcome];
}

// The notes typed in this session, else the note the round already records.
function notesOf(
  notes: ReadonlyMap<string, string>,
  reviewer: ApprovalReviewer,
) {
  const typed = notes.get(reviewer.id);
  if (typed !== undefined) return typed;
  const note = reviewer.decision?.note;
  if (note === undefined) return "";
  return note;
}

// Named reviewers from input come first, then reviewers from filed packages not already named.
function initialReviewers(
  named: readonly ReviewerInput[],
  packaged: readonly ReviewerInput[],
): ReviewerInput[] {
  const combined: ReviewerInput[] = [...named];
  const seen = new Set(named.map(reviewerKey));
  for (const reviewer of packaged) {
    const key = reviewerKey(reviewer);
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push(reviewer);
  }
  return combined;
}

// The named reviewers first, then each saved one not already named.
function offeredOf(
  named: readonly ReviewerInput[],
  saved: readonly WorkspaceReviewer[],
): ReviewerInput[] {
  const offered: ReviewerInput[] = [...named];
  const seen = new Set(named.map(reviewerKey));
  for (const reviewer of saved) {
    if (seen.has(reviewerKey(reviewer))) continue;
    const input: ReviewerInput = {
      name: reviewer.name,
      persona: reviewer.persona,
    };
    if (reviewer.goal !== undefined) input.goal = reviewer.goal;
    if (reviewer.email !== undefined) input.email = reviewer.email;
    offered.push(input);
  }
  return offered;
}

function pickLabel(picked: number, packageVersion: number | undefined) {
  if (picked === 0) return text.signOff.skip;
  if (packageVersion === undefined) return text.signOff.generate;
  return text.signOff.start;
}

const SKIPPED: Answer = { chose: "skip" };

// While the packages are not read, the deck shows that state and the download is disabled.
function versionOf(
  packages: Packages,
  reviewer: ApprovalReviewer,
  roundVersion: number,
) {
  if (packages.is !== "read") return roundVersion;
  return reviewerVersion(reviewer, roundVersion, packages.bundles);
}

function decisionOf(
  reviewer: ApprovalReviewer,
  heard: Heard,
  notes: string,
): Decision {
  const decision: Decision = {
    reviewerId: reviewer.id,
    name: reviewer.name,
    persona: reviewer.persona,
    choice: heard,
  };
  const trimmed = notes.trim();
  if (heard === "feedback" && trimmed !== "") decision.notes = trimmed;
  return decision;
}

// Nothing is sent until the person chose for every reviewer, so no one is skipped unasked.
function decisionsOf(
  reviewers: readonly ApprovalReviewer[],
  picks: ReadonlyMap<string, Heard>,
  notes: ReadonlyMap<string, string>,
): Decision[] | undefined {
  const decisions: Decision[] = [];
  for (const reviewer of reviewers) {
    const heard = heardOf(picks, reviewer);
    if (heard === undefined) return undefined;
    decisions.push(decisionOf(reviewer, heard, notesOf(notes, reviewer)));
  }
  return decisions;
}

function recorded(
  heard: Recordable,
  notes: string | undefined,
): RecordReviewerDecision {
  const input: RecordReviewerDecision = { outcome: OUTCOMES[heard] };
  if (notes !== undefined) input.note = notes;
  return input;
}

function sendLabel(
  reviewers: readonly ApprovalReviewer[],
  picks: ReadonlyMap<string, Heard>,
) {
  if (reviewers.some((reviewer) => heardOf(picks, reviewer) === "feedback"))
    return text.signOff.sendChanges;
  return text.signOff.proceed;
}

function responsesTitle(reviewers: readonly ApprovalReviewer[]) {
  const [only, ...others] = reviewers;
  if (only !== undefined && others.length === 0)
    return text.signOff.ready(only.name);
  return text.signOff.heading;
}

// The frame's heading is hidden for this one, which names what the card is about over the question.
function SignOffCard({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <ScreenCard title={title} actions={actions} className={styles.card}>
      <div className={styles.body}>
        <header className={styles.ask}>
          <p className={styles.topic}>{text.signOff.topic}</p>
          <h3 className={styles.question}>{title}</h3>
        </header>
        {children}
      </div>
    </ScreenCard>
  );
}

function Choice({
  type,
  name,
  checked,
  label,
  description,
  onPick,
}: {
  type: "checkbox" | "radio";
  name?: string;
  checked: boolean;
  label: string;
  description?: string;
  onPick: () => void;
}) {
  return (
    <label className={styles.choice}>
      <span className={styles.mark}>
        <input type={type} name={name} checked={checked} onChange={onPick} />
        {type === "checkbox" && (
          <span className={styles.tick} aria-hidden="true" />
        )}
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
  listed,
  documents,
  reviews,
  named,
  packaged,
  submit,
  submitting,
  onStarted,
}: {
  listed: ApprovalRoundList;
  documents: ProjectDocuments;
  reviews: Reviews;
  named: readonly ReviewerInput[];
  packaged: readonly ReviewerInput[];
  submit: Submit;
  submitting: boolean;
  onStarted: (round: ApprovalRound) => void;
}) {
  let saved = NONE;
  if (listed.workspaceReviewers !== undefined)
    saved = listed.workspaceReviewers;
  const initial = initialReviewers(named, packaged);
  const offered = offeredOf(initial, saved);
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(initial.map(reviewerKey)),
  );
  // Starting a round is a hub call before any answer, so the host's submitting does not cover it.
  const [starting, setStarting] = useState(false);
  const [fault, setFault] = useState<string | null>(null);
  const packageVersion = newestPackage(documents);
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
    setStarting(true);
    setFault(null);
    try {
      onStarted(
        await reviews.start({
          packageVersion,
          expiry: EXPIRY,
          reviewers: chosen,
        }),
      );
    } catch (cause) {
      setFault(faultOf(cause, text.signOff.startFailed));
    } finally {
      setStarting(false);
    }
  };

  return (
    <SignOffCard
      title={text.signOff.pickHeading}
      actions={
        <ScreenActions note={fault}>
          <Button
            type="button"
            size="sm"
            disabled={submitting || starting}
            onClick={() => void go()}
          >
            {pickLabel(chosen.length, packageVersion)}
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
              type="checkbox"
              checked={picked.has(key)}
              label={reviewer.name}
              description={reviewer.persona}
              onPick={() => toggle(key)}
            />
          );
        })}
      </div>
    </SignOffCard>
  );
}

function ReviewerDeck({
  reviewer,
  version,
  packages,
}: {
  reviewer: ApprovalReviewer;
  version: number;
  packages: Packages;
}) {
  if (packages.is === "reading")
    return <Note role="status">{text.signOff.readingDecks}</Note>;
  if (packages.is === "failed") return <Fault>{packages.fault}</Fault>;
  const bundle = packages.bundles.get(version);
  if (bundle === undefined) return <Note>{text.signOff.noDeck}</Note>;
  return (
    <section aria-label={text.signOff.deckLabel(reviewer.name)}>
      <SlidesView deck={bundle.deck} />
    </section>
  );
}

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
  reviewer: ApprovalReviewer;
  version: number;
  packages: Packages;
  heard: Heard | undefined;
  notes: string;
  onHeard: (heard: Heard) => void;
  onNotes: (notes: string) => void;
  onDownload: () => void;
}) {
  const [deckOpen, setDeckOpen] = useState(false);
  const group = useId();
  let deckToggle = VIEW_DECK;
  if (deckOpen) deckToggle = HIDE_DECK;
  return (
    <div className={styles.reviewer}>
      <div className={styles.head}>
        <span className={styles.who}>
          <span className={styles.name}>{reviewer.name}</span>
          <span className={styles.persona}>{reviewer.persona}</span>
        </span>
        <span className={styles.tools}>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={deckOpen}
            aria-label={deckToggle.label(reviewer.name)}
            onClick={() => setDeckOpen(!deckOpen)}
          >
            {deckToggle.words}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={text.signOff.downloadLabel(reviewer.name)}
            disabled={packages.is !== "read"}
            onClick={onDownload}
          >
            {text.signOff.download}
          </Button>
        </span>
      </div>
      {deckOpen && (
        <ReviewerDeck
          reviewer={reviewer}
          version={version}
          packages={packages}
        />
      )}
      <div
        role="radiogroup"
        aria-label={text.signOff.decisionLabel(reviewer.name)}
        className={styles.choices}
      >
        {HEARD.map((choice) => (
          <Choice
            key={choice}
            type="radio"
            name={group}
            checked={heard === choice}
            label={text.signOff.choices[choice]}
            onPick={() => onHeard(choice)}
          />
        ))}
      </div>
      {heard === "feedback" && (
        <TextInput
          aria-label={text.signOff.notesLabel(reviewer.name)}
          placeholder={text.signOff.notesPlaceholder}
          value={notes}
          onChange={(event) => onNotes(event.target.value)}
        />
      )}
    </div>
  );
}

// Card B: what each reviewer said, recorded on the round, then answered.
function Responses({
  round,
  packages,
  reviews,
  submit,
  submitting,
}: {
  round: ApprovalRound;
  packages: Packages;
  reviews: Reviews;
  submit: Submit;
  submitting: boolean;
}) {
  const [heard, setHeard] = useState<ReadonlyMap<string, Heard>>(new Map());
  const [notes, setNotes] = useState<ReadonlyMap<string, string>>(new Map());
  // Recording on the round is a hub call before the answer, so the host's submitting does not cover it.
  const [recording, setRecording] = useState(false);
  const [fault, setFault] = useState<string | null>(null);

  const download = async (reviewer: ApprovalReviewer, version: number) => {
    setFault(null);
    try {
      saveFile(
        await reviews.packageZip(version, {
          name: reviewer.name,
          persona: reviewer.persona,
          reviewerId: reviewer.id,
          roundId: round.roundId,
        }),
      );
    } catch (cause) {
      setFault(faultOf(cause, text.signOff.downloadFailed));
    }
  };

  const decisions = decisionsOf(round.reviewers, heard, notes);

  const save = async (sent: Decision[]) => {
    setRecording(true);
    setFault(null);
    try {
      // Only what the person changed here is recorded again; the rest is on the round already.
      await Promise.all(
        sent.map(async ({ reviewerId, choice, notes: said }) => {
          if (!heard.has(reviewerId) && !notes.has(reviewerId)) return;
          if (choice === "skip") return;
          await reviews.decide(
            round.roundId,
            reviewerId,
            recorded(choice, said),
          );
        }),
      );
      // The hub settles a round only once every reviewer decided, so a skip leaves it open.
      if (sent.every((decision) => decision.choice === "approve"))
        await reviews.settle(round.roundId);
      await submit({
        roundId: round.roundId,
        packageVersion: round.packageVersion,
        reviewers: sent,
      });
    } catch (cause) {
      setFault(faultOf(cause, text.signOff.recordFailed));
    } finally {
      setRecording(false);
    }
  };

  const busy = submitting || recording;
  return (
    <SignOffCard
      title={responsesTitle(round.reviewers)}
      actions={
        <ScreenActions note={fault} declines>
          <Button
            type="button"
            size="sm"
            disabled={busy || decisions === undefined}
            onClick={() => {
              if (decisions !== undefined) void save(decisions);
            }}
          >
            {sendLabel(round.reviewers, heard)}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void submit(SKIPPED)}
          >
            {text.signOff.skipSignOff}
          </Button>
        </ScreenActions>
      }
    >
      <div className={styles.signOff}>
        {round.reviewers.map((reviewer) => {
          const version = versionOf(packages, reviewer, round.packageVersion);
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
      </div>
    </SignOffCard>
  );
}

function OpenSignOff({
  documents,
  reviews,
  named,
  submit,
  submitting,
}: {
  documents: ProjectDocuments;
  reviews: Reviews;
  named: readonly ReviewerInput[];
  submit: Submit;
  submitting: boolean;
}) {
  const [started, setStarted] = useState<ApprovalRound | undefined>();
  const listed = useListed(reviews);
  let round = started;
  if (round === undefined && listed.is === "read")
    round = openRound(listed.listed);
  const packages = usePackages(documents, round);
  // One placeholder per state, set here: a child's would be overwritten by this one's effect.
  let placeholder: string = text.signOff.nameSomeone;
  if (round !== undefined) placeholder = text.signOff.describeChanges;
  usePromptPlaceholder(placeholder);
  if (listed.is === "reading")
    return (
      <SignOffCard title={text.signOff.pickHeading}>
        <Note role="status">{text.round.loading}</Note>
      </SignOffCard>
    );
  if (listed.is === "failed")
    return (
      <SignOffCard title={text.signOff.pickHeading}>
        <Fault>{listed.fault}</Fault>
      </SignOffCard>
    );
  if (round === undefined) {
    if (packages.is === "reading")
      return (
        <SignOffCard title={text.signOff.pickHeading}>
          <Note role="status">{text.round.loading}</Note>
        </SignOffCard>
      );
    if (packages.is === "failed")
      return (
        <SignOffCard title={text.signOff.pickHeading}>
          <Fault>{packages.fault}</Fault>
        </SignOffCard>
      );
    let saved = NONE;
    if (listed.listed.workspaceReviewers !== undefined)
      saved = listed.listed.workspaceReviewers;
    return (
      <PickReviewers
        listed={listed.listed}
        documents={documents}
        reviews={reviews}
        named={named}
        packaged={packageReviewers(packages.bundles, saved)}
        submit={submit}
        submitting={submitting}
        onStarted={setStarted}
      />
    );
  }
  return (
    <Responses
      round={round}
      packages={packages}
      reviews={reviews}
      submit={submit}
      submitting={submitting}
    />
  );
}

export function SignOffScreen({
  prepared: { data, resources },
  submit,
  submitting,
  answer,
}: Props) {
  if (answer !== undefined)
    return (
      <ScreenSettled asked={text.signOff.answered} answer={chose(answer)} />
    );
  return (
    <OpenSignOff
      documents={resources.documents}
      reviews={resources.reviews}
      named={data.reviewers ?? NO_NAMES}
      submit={submit}
      submitting={submitting}
    />
  );
}

export default SignOffScreen;
