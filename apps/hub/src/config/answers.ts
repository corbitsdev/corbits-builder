import { wrongCount, wrongText, type Refusal } from "@corbits-builder/plugin";
import { HUB_NOTE_LEAD } from "@corbits-builder/schemas/conversation";
import type { ProtectedStep } from "@corbits-builder/plugin-host/plan";

// The hub's note to the coordinator once the person approved a document they were reading, when no
// open question asked for all of what they have now approved.
export const documentApprovedNote = (kind: string, version: number) =>
  `${HUB_NOTE_LEAD}The person approved the ${kind.replaceAll("_", " ")}, version ${String(version)}.\n\nThey approved it while reading it, without being asked, and Builder recorded the approval of exactly that version, so approved:${kind} holds now and through later versions.`;

// The answers route's refusal, written for the person: the screen was shown and its question is
// still open; only the answer they sent does not fit it.
export const answerRefusedText = (screen: string, refusal: Refusal) =>
  [
    `Your answer to ${screen} was not saved because it does not fit what the screen takes. ${wrongCount(refusal)}`,
    "",
    ...wrongText(refusal),
    "",
    "Nothing was saved and the question is still open, so it can be answered again with these corrected.",
  ].join("\n");

// The hub's note to the coordinator once the person declined an optional plan step, or restored one.
export const stepDeclinedNote = (title: string, declined: boolean) =>
  declined
    ? `${HUB_NOTE_LEAD}The person declined the plan step "${title}".\n\nDo not start it or do its work another way; carry on with the rest of the plan. It stays declined until they restore it on the plan.`
    : `${HUB_NOTE_LEAD}The person restored the plan step "${title}" they had declined.\n\nIt is part of the plan again; start it when the plan reaches it.`;

// Why the coordinator cannot take out of the plan a step the person declined or asked to be consulted on.
export const stepKeptText = (title: string, declined: boolean) =>
  `The person ${declined ? "declined" : "asked to be consulted before"} "${title}", so it stays in the plan; leave it there and carry on with the rest.`;

const DROP_WITH_THE_PERSON =
  "Add steps instead of replacing the plan; to drop this work, put the change of direction to the person on the screen for that (discover lists it) and remove the step only after they agree.";

// Why the coordinator cannot take a step out of the plan, and what it may do instead.
const PROTECTED_STEP_TEXT: Record<ProtectedStep["reason"], string> = {
  approval:
    "is waiting for the person's approval, so only they can take it out of the plan. Have the person approve it, or, if they said to stop asking, open the screen that hands approvals over to Builder (discover lists it).",
  done: "is done and stays in the plan as the record of the work. Add steps instead of replacing the plan.",
  started: `is running, so only the person can take it out of the plan. ${DROP_WITH_THE_PERSON}`,
  underway: `is part of a plan that is under way, so only the person can take it out of the plan. ${DROP_WITH_THE_PERSON}`,
  optional:
    "is optional, so it is the person's to decline, and it stays in the plan until they do. Leave it there and carry on with the next step.",
};

export const stepProtectedText = (
  title: string,
  reason: ProtectedStep["reason"],
) => `"${title}" ${PROTECTED_STEP_TEXT[reason]}`;

// Why a plan step cannot be declined, for the person.
export const STEP_REQUIRED_TEXT =
  "This step is required by the plan, so it cannot be declined. Only a step marked optional can be.";
export const STEP_RUNNING_TEXT =
  "This step is running, so it cannot be declined until it stops.";

// The hub's note to the coordinator once the person gave the go-ahead for a step they asked to be consulted on.
export const stepGoAheadNote = (title: string) =>
  `${HUB_NOTE_LEAD}The person gave the go-ahead for the plan step "${title}".\n\nStart it when the plan reaches it.`;

// The hub's note to the coordinator once the person turned "ask me first" on or off for a plan step.
export const stepAskFirstNote = (title: string, askFirst: boolean) =>
  askFirst
    ? `${HUB_NOTE_LEAD}The person asked to be consulted before the plan step "${title}" starts.\n\nDo not start it until they give the go-ahead on the plan.`
    : `${HUB_NOTE_LEAD}The person no longer wants to be consulted before the plan step "${title}" starts.\n\nStart it when the plan reaches it.`;

export const actionUnmetText = (needs: string) =>
  `This can't run yet. It needs ${needs}.`;

// Why an action the person ran from a screen did nothing: what it would tell the coordinator has
// no one to hear it.
export const COORDINATOR_NOT_RUNNING_TEXT =
  "Builder isn't running for this project right now, so nothing was done. Try again in a moment.";

// Why a plan step cannot be given a go-ahead, for the person.
export const STEP_NOT_ASK_FIRST_TEXT =
  "This step was not set to ask you first, so it needs no go-ahead.";

export const taskNote = (says: string, action: string, note: string) =>
  `${HUB_NOTE_LEAD}${says}\n\nThey ran ${action} from its screen.\n\n${note}`;
export const workflowAddedNote = (title: string, action: string) =>
  `${HUB_NOTE_LEAD}The person gave the go-ahead for "${title}".\n\nThey ran ${action} from its screen.\n\nBuilder added "${title}" to the plan with their go-ahead. Carry it out now without asking them again; if a check it needs has not run, run it first.`;
