import {
  QuestionOutcomes,
  QuestionEntry,
  type AnswerOutcome,
} from "./question-outcome.tsx";
import { wording } from "../../../config.ts";
import type {
  Credentials,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
/**
 * A plugin's screen as the room hosts it, in each state a person can meet it, for the
 * screens' stories: the real host around the real view, with the project's values, the host's
 * supplies and the hub's answer stood in by plain values.
 */
import {
  useContext,
  useLayoutEffect,
  useState,
  type ComponentType,
} from "react";
import { type Type } from "arktype";
import {
  ScreenActionBuilder,
  screenPlacement,
  type ProjectRead,
  type ProjectValues,
  type Screen,
  type PlanStepRead,
} from "@corbits-builder/plugin";
import type { ReadyPlanOffer } from "@corbits-builder/schemas/project";
import type { QuestionAnswer } from "@corbits-builder/schemas/conversation";
import type { ApprovalRound } from "@corbits-builder/schemas/approval-round";
import { ActionsSlot } from "@corbits-builder/plugin-ui/screen-actions";
import { ClosedQuestions } from "./questions-card.tsx";
import { ScreenInBox } from "./screen-in-box.testing.tsx";
import { sampleDesign } from "../design/sample-design.ts";
import {
  ScreenQuestion,
  screenHost,
  type HostSupplies,
  type ViewResources,
} from "./screen-question.tsx";

/** Where the story's question stands. */
export type ScreenState =
  | "open"
  | "chosen"
  | "sending"
  | "refused"
  | "answered"
  | "replied"
  | "closed"
  | "missing";

// A package out with two reviewers: one asked for changes, one has not answered.
const STORY_ROUND: ApprovalRound = {
  roundId: "round-1",
  projectId: "project-1",
  artifactId: "artifact-package",
  packageVersion: 1,
  packageSha256: "a".repeat(64),
  expiry: "7d",
  status: "open",
  createdAt: "2026-11-17T09:00:00.000Z",
  expiresAt: "2026-11-24T09:00:00.000Z",
  reviewers: [
    {
      id: "reviewer-priya",
      name: "Priya Nair",
      persona: "Budget approver",
      state: "decided",
      decision: {
        outcome: "request_changes",
        note: "The Saturday staffing numbers need a source.",
        slideNotes: [],
        decidedAt: "2026-11-18T10:00:00.000Z",
      },
    },
    {
      id: "reviewer-sam",
      name: "Sam Ortiz",
      persona: "Project owner",
      state: "sent",
    },
  ],
  triage: [
    {
      itemId: "finding-1",
      roundId: "round-1",
      reviewerId: "reviewer-priya",
      reviewerName: "Priya Nair",
      persona: "Budget approver",
      text: "Say where the Saturday staffing numbers come from.",
      slide: 4,
      status: "pending",
    },
  ],
};

// The states a question still waits in, which the room draws in the prompt box.
const WAITING: ReadonlySet<ScreenState> = new Set([
  "open",
  "chosen",
  "sending",
  "refused",
]);

// A story has no hub, so every credential call is refused as an unreachable hub would be.
const refused = () => Promise.reject(new Error("503"));
const storyCredentials: Credentials = {
  apiKey: { save: refused },
  signIn: {
    saved: refused,
    start: refused,
    status: refused,
    cancel: refused,
    disconnect: refused,
  },
  serverKey: { held: refused, issue: refused, connect: refused },
};

export const storySupplies: HostSupplies = {
  design: {
    files: sampleDesign,
    version: 2,
    approval: { option: "design-option-2" },
  },
  earlierAnswer: undefined,
  documents: {
    list: [
      {
        kind: "build_plan",
        title: "Build plan",
        artifactId: "artifact-plan",
        version: 2,
        // As a document's own In short section reads: a few points, each a line or two.
        summary: [
          "- A web app for a small bakery to take **Saturday orders** online, built in two weeks.",
          "- Customers pick cakes, choose a **pickup time** and pay a deposit; the shop sees every order in **one list**.",
          "- Not in the first version: delivery, loyalty points, or more than one shop.",
        ].join("\n"),
      },
    ],
    read: () => Promise.reject(new Error("No document is read in this story.")),
    open: () => undefined,
  },
  designConcepts: [
    {
      label: "Warm",
      direction: "Soft cream ground, rounded cards, a friendly serif.",
      files: sampleDesign,
      version: 1,
      approval: { option: "design-option-1" },
    },
    {
      label: "Crisp",
      direction: "White ground, sharp edges, a tight sans serif.",
      files: sampleDesign,
      version: 1,
      approval: { option: "design-option-2" },
    },
  ],
  reply: { drafted: false },
  credentials: storyCredentials,
  reviews: {
    list: () =>
      Promise.resolve({
        rounds: [STORY_ROUND],
        canStart: true,
        workspaceReviewers: [
          { id: "saved-jordan", name: "Jordan Lee", persona: "CTO" },
        ],
      }),
    start: () => Promise.resolve(STORY_ROUND),
    decide: () => Promise.resolve(STORY_ROUND),
    settle: () => Promise.resolve(STORY_ROUND),
    triage: () => Promise.resolve(STORY_ROUND),
    packageZip: () => Promise.resolve(new File([], "approval-package.zip")),
  },
  asked: () => undefined,
};

// The project as the hub reads it for a screen, from the story's values, plan and ready-made plans.
const storyRead = (
  values: ProjectValues,
  plan: readonly PlanStepRead[],
  plans: (group: string) => readonly ReadyPlanOffer[],
): ProjectRead => ({
  value: (name) => values[name] ?? null,
  facts: new Set(),
  plan,
  planned: [],
  now: Date.now(),
  app: { version: undefined },
  coordinator: { working: false, since: undefined },
  runs: [],
  asking: [],
  plans,
});

/** One plugin's screen action, hosted as the interface hosts it. */
export function storyScreen<In, Out, Data, Prepared>(
  handle: string,
  declared: unknown,
  plugin: {
    screen: Screen<In, Out, Data, Prepared, ViewResources>;
    view: ComponentType<
      ScreenViewProps<
        Type<In>["infer"],
        Type<Out>["infer"],
        Prepared,
        ViewResources
      >
    >;
    data: Type<Data>["infer"];
  },
) {
  return {
    host: screenHost(handle, ScreenActionBuilder.assert(declared), plugin),
    // The room asks every screen that does not take the main pane in the prompt box.
    inBox: !screenPlacement(plugin.screen).mainPane,
    label: (input: unknown) =>
      plugin.screen.describe.says?.label(plugin.screen.input.assert(input)) ??
      handle,
    // What the hub would prepare for a question with this input, for a screen that prepares so.
    asked: (input: unknown, project: ProjectRead) =>
      plugin.screen.fromProject?.(plugin.screen.input.assert(input), project),
  };
}

export function ScreenStory({
  screen,
  state,
  input,
  project,
  draft,
  output,
  plan = [],
  plans = () => [],
  inSpace = false,
  inThread = false,
  loading = false,
  supplies = storySupplies,
}: {
  screen: ReturnType<typeof storyScreen>;
  state: ScreenState;
  input: Record<string, unknown>;
  project: ProjectValues;
  /** What the person has chosen, kept in the states after they chose. */
  draft?: Record<string, unknown>;
  /** What they chose, in the "answered" state. */
  output?: Record<string, unknown>;
  /** The project's plan steps a screen that prepares from the project reads. */
  plan?: readonly PlanStepRead[];
  /** The installed ready-made plans a screen that prepares from the project reads. */
  plans?: (group: string) => readonly ReadyPlanOffer[];
  /** Drawn in the plugin space, as the room draws a screen for the page, not as a thread entry. */
  inSpace?: boolean;
  /** Drawn as an entry in the conversation, where its own way out is offered, not in the box. */
  inThread?: boolean;
  /** The project read never resolves, to show the screen's loading state. */
  loading?: boolean;
  /** What the host supplies the screen, where a story shows it without one of them. */
  supplies?: HostSupplies;
}) {
  const signalName = `story-${state}`;
  // A room story already hosts the screen, in the box or beside it, and gives it its row.
  const hosted = useContext(ActionsSlot) !== null;
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const key = `unsent:screen:${signalName}`;
    const kept =
      state === "chosen" || state === "sending" || state === "refused";
    if (draft === undefined || !kept) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(draft));
    setReady(true);
  }, [signalName, draft, state]);
  // An answer the hub took settles the question, as the room does.
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, AnswerOutcome>>(
    new Map(),
  );
  const [given, setGiven] = useState<QuestionAnswer>();
  if (!ready) return null;
  if (state === "closed")
    return <ClosedQuestions asks={[screen.label(input)]} />;
  const answers: Partial<Record<ScreenState, QuestionAnswer>> = {
    answered: { output: output ?? {} },
    replied: { reply: "Make the headings bolder instead." },
  };
  const question = (
    <ScreenQuestion
      signalName={signalName}
      host={state === "missing" ? undefined : screen.host}
      input={input}
      projectValues={{
        read: () =>
          loading ? new Promise<never>(() => {}) : Promise.resolve(project),
      }}
      answer={given ?? answers[state]}
      disabled={state === "sending"}
      // Refused stories fail every send, so the fault shows once something is sent.
      onAnswer={(answer) => {
        if (state === "refused") {
          setOutcomes(
            new Map([
              [
                signalName,
                {
                  kind: "refused",
                  fault: wording.questions.answerFault.refused,
                },
              ],
            ]),
          );
          return Promise.resolve(false);
        }
        setOutcomes(new Map([[signalName, { kind: "accepted", answer }]]));
        setGiven(answer);
        return Promise.resolve(true);
      }}
      supplies={{
        ...supplies,
        asked: () =>
          loading
            ? undefined
            : screen.asked(input, storyRead(project, plan, plans)),
      }}
    />
  );
  if (inSpace)
    return <QuestionOutcomes value={outcomes}>{question}</QuestionOutcomes>;
  const entry = (
    <QuestionEntry signalName={signalName}>{question}</QuestionEntry>
  );
  return (
    <QuestionOutcomes value={outcomes}>
      {screen.inBox && !inThread && !hosted && WAITING.has(state) ? (
        <ScreenInBox>{entry}</ScreenInBox>
      ) : (
        entry
      )}
    </QuestionOutcomes>
  );
}
