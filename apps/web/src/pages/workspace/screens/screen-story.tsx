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
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import type { Type } from "arktype";
import type { Decorator } from "@storybook/react-vite";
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
import { ActionsSlot } from "@corbits-builder/plugin-ui/screen-actions";
import { ClosedQuestions } from "./questions-card.tsx";
import { ScreenInBox } from "./screen-in-box.testing.tsx";
import { sampleDesign } from "../design/sample-design.ts";
import {
  ScreenQuestion,
  screenHost,
  unsentScreenKey,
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
  project: "story-project",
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
    packageZip: () => Promise.resolve(new File([], "approval-package.zip")),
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
  asked: () => undefined,
};

/** A story frame as tall as the viewport, for a screen that fills the room's pane. */
export const fullHeight: Decorator = (Story) => (
  <div
    style={{
      height: "100vh",
      display: "flex",
      flexDirection: "column",
      padding: 16,
    }}
  >
    <Story />
  </div>
);

/** A story frame as wide as the step that holds the component. */
export const storyWidth =
  (width: number): Decorator =>
  (Story) => (
    <div style={{ width }}>
      <Story />
    </div>
  );

// The project as the hub reads it for a screen, from the story's values, settings, plan and ready-made plans.
const storyRead = (
  values: ProjectValues,
  settings: Readonly<Record<string, unknown>>,
  plan: readonly PlanStepRead[],
  plans: (group: string) => readonly ReadyPlanOffer[],
): ProjectRead => ({
  value: (name) => values[name] ?? null,
  setting: (key) => settings[key],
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
  const builder = ScreenActionBuilder.assert(declared);
  return {
    handle,
    builder,
    host: screenHost(handle, builder, plugin),
    // The room asks every screen that does not take the main pane in the prompt box.
    inBox: !screenPlacement(plugin.screen).mainPane,
    reply: screenPlacement(plugin.screen).promptBox?.reply,
    label: (input: unknown) =>
      plugin.screen.describe.says?.label(plugin.screen.input.assert(input)) ??
      handle,
    // What the hub would prepare for a question with this input, for a screen that prepares so.
    asked: (input: unknown, project: ProjectRead) =>
      plugin.screen.fromProject?.(plugin.screen.input.assert(input), project),
  };
}

function SeededDraft({
  unsentKey: key,
  state,
  draft,
  children,
}: {
  unsentKey: string;
  state: ScreenState;
  draft: unknown;
  children: ReactNode;
}) {
  useState(() => {
    const kept =
      state === "chosen" || state === "sending" || state === "refused";
    if (draft === undefined || !kept) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(draft));
    return null;
  });
  return children;
}

export function ScreenStory({
  screen,
  state,
  input,
  project,
  settings = {},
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
  /** Plugin settings values read via project.setting(key). */
  settings?: Readonly<Record<string, unknown>>;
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
  const projectValues = useMemo(
    () => ({
      read: () =>
        loading ? new Promise<never>(() => {}) : Promise.resolve(project),
    }),
    [loading, project],
  );
  const seedKey = `${signalName}:${state}:${JSON.stringify(draft)}`;
  // An answer the hub took settles the question, as the room does.
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, AnswerOutcome>>(
    () => {
      // The room records an answer on its way, so the sending state holds one.
      if (state === "sending")
        return new Map([[signalName, { kind: "sending" }]]);
      return new Map();
    },
  );
  const [given, setGiven] = useState<QuestionAnswer>();
  if (state === "closed")
    return <ClosedQuestions asks={[screen.label(input)]} />;
  const answers: Partial<Record<ScreenState, QuestionAnswer>> = {
    answered: { output: output ?? {} },
    replied: { reply: "Make the headings bolder instead." },
  };
  const question = (
    <SeededDraft
      key={seedKey}
      unsentKey={unsentScreenKey(
        signalName,
        screen.handle,
        screen.builder,
        supplies.design,
      )}
      state={state}
      draft={draft}
    >
      <ScreenQuestion
        signalName={signalName}
        host={state === "missing" ? undefined : screen.host}
        input={input}
        projectValues={projectValues}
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
          // Each state is its own project, so stories drawn side by side keep their own drafts.
          project: signalName,
          asked: () =>
            loading
              ? undefined
              : screen.asked(input, storyRead(project, settings, plan, plans)),
        }}
      />
    </SeededDraft>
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
