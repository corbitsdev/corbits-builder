import { type } from "arktype";
import { DocumentKind } from "@corbits-builder/schemas/artifact";
import { PlanStepApprovalWrite } from "@corbits-builder/schemas/plan";
import { Credentials } from "./credentials.ts";
import { AppStarter } from "./stack.ts";
import { WhenSaved } from "./when-saved.ts";

// Something true of the project that Builder works out from what it stores, such as "app_exists". A
// workflow's fact may name one of its input fields, as "filed:{kind}", for the value passed there.
// What an action requires may also name a fact that must not hold, as "!app_exists".
export type Fact = string;

const Facts = type("string > 0").array();
// Alternatives, each the facts that together let a plugin start or a screen open.
const Requires = Facts.atLeastLength(1).array().atLeastLength(1);

// What a link value holds: an http or https address the person gave. Kept as an object so a value
// that may be text or a link says which it is.
export const LinkValue = type({
  "+": "reject",
  link: type("string.url")
    .and(/^https?:\/\//i)
    .describe("an http or https address"),
});

// What a file value holds: a file the person attached to the project, by the id its material was
// filed under, and its name, which Builder fills in from the material.
export const FileValue = type({
  "+": "reject",
  file: "string > 0",
  "name?": "string > 0",
});

const ValueType = type("'text' | 'json' | 'link' | 'file'");

// A named piece of project data a plugin brings, such as "brand.guidelines": what it holds, in one
// line, and what Builder checks a saved value against. text is a string; json is any JSON value;
// link and file are as above. A list of types takes a value of any one of them.
export const ValueDeclaration = type({
  "+": "reject",
  about: "string > 0",
  type: ValueType.or(ValueType.array().atLeastLength(2)),
  // A value no model may read, such as a link that works like a password. The person sees it in the
  // interface and a plugin's tool code reads it through the run's values. Any text a model reads
  // shows the value's about in place of its content. Only the person or a plugin's tool code saves
  // it.
  "private?": "true",
  // A value only some projects use: no text a model reads names it until the project has saved it.
  "quiet?": "true",
  "whenSaved?": WhenSaved,
});
export type ValueDeclaration = typeof ValueDeclaration.infer;

// A look a design can start from: its id, what a person calls it, the theme of the plugin's themes
// it starts from, when it starts from one, and how its designer adjusts that theme's tokens.
const DesignLook = type({
  "+": "reject",
  id: "string > 0",
  label: "string > 0",
  "theme?": "string > 0",
  direction: "string > 0",
});

// What a plugin that drafts designs brings for the host to show and seed them with: the folder of
// form factors, one per folder named for the kind of screen a product is for, with its rules, sizes
// and any starting files; the folder of themes, one sample design per folder named for its id; and
// the looks the coordinator draws a varied set of design concepts from.
export const DesignBuilder = type({
  "+": "reject",
  "formFactors?": "string > 0",
  "themes?": "string > 0",
  looks: DesignLook.array().atLeastLength(1),
  "tokens?": { "+": "reject", sets: "string > 0", use: "string > 0" },
});
export type DesignBuilder = typeof DesignBuilder.infer;

/** The look a concept, by its label, starts from, when one of the declared looks has that label. */
export const lookOf = (design: DesignBuilder, label: string) =>
  design.looks.find(
    (look) => look.label.toLowerCase() === label.trim().toLowerCase(),
  );

// Something put in front of the person: the coordinator opens it with execute, naming the plugin
// and the action, and the person's answer is the result.
export const SurfaceActionBuilder = type({
  "+": "reject",
  "requires?": Requires,
  "reads?": "string[]",
  "returns?": Facts,
  "host?": "string[]",
});
export type SurfaceActionBuilder = typeof SurfaceActionBuilder.infer;

// Another agent does the work in its own run, with the facts it needs to start and the facts its
// finished work makes.
export const DirectorActionBuilder = type({
  "+": "reject",
  "requires?": Requires,
  returns: Facts,
  start: type({ workflow: "string > 0", "[string]": "unknown" }).or({
    "+": "reject",
    agent: "string > 0",
  }),
  "reads?": "string[]",
  writes: type("string[]").default(() => []),
  "provisions?": "string[] > 0",
  "presents?": "string[] > 0",
  "minutes?": "number > 0",
});
export type DirectorActionBuilder = typeof DirectorActionBuilder.infer;

export const IntentActionBuilder = type({
  "+": "reject",
  "requires?": Requires,
});
export type IntentActionBuilder = typeof IntentActionBuilder.infer;

// The workspace an agent works in, as a plugin's module declares it: an app workspace is the
// project's code, which the host serves from stack.run while someone looks; a design workspace holds
// a mockup.
export const Workspace = type({
  "+": "reject",
  kind: "'app' | 'design'",
});
export type Workspace = typeof Workspace.infer;

// A review an agent makes of its own finished work before the person sees it: the file or module
// that holds what it is told, in the same conversation, the plugin's toggle that turns this on, and
// the minutes it has.
const AgentReview = type({
  "+": "reject",
  message: "string > 0",
  setting: "string > 0",
  minutes: "number > 0",
});
export type AgentReview = typeof AgentReview.infer;

// An agent the host builds from its declaration alone.
export const AgentBuilder = type({
  "+": "reject",
  prompt: "string > 0",
  "skills?": "string > 0",
  "files?": "string > 0",
  "workspace?": "string > 0",
  "inputs?": "string > 0",
  "network?": "'none'",
  "review?": AgentReview,
});
export type AgentBuilder = typeof AgentBuilder.infer;

// One step of a ready-made plan: a plugin action, an outcome document the coordinator writes, or
// an include of another plan's steps.
const ReadyPlanActionStep = type({
  "+": "reject",
  plugin: "string > 0",
  action: "string > 0",
  requires: Facts.default(() => []),
  "optional?": "boolean",
  "approval?": PlanStepApprovalWrite,
  "after?": { "+": "reject", plugin: "string > 0", action: "string > 0" },
  "title?": "string > 0",
  "input?": "Record<string, unknown>",
});
type ReadyPlanActionStep = typeof ReadyPlanActionStep.infer;

const ReadyPlanOutcomeStep = type({
  "+": "reject",
  title: "string > 0",
  kind: DocumentKind,
  requires: Facts.default(() => []),
  "optional?": "boolean",
  "approval?": PlanStepApprovalWrite,
});
type ReadyPlanOutcomeStep = typeof ReadyPlanOutcomeStep.infer;

const ReadyPlanIncludeStep = type({
  "+": "reject",
  include: "string > 0",
});
type ReadyPlanIncludeStep = typeof ReadyPlanIncludeStep.infer;

export const ReadyPlanStepBuilder =
  ReadyPlanActionStep.or(ReadyPlanOutcomeStep);
export type ReadyPlanStepBuilder = typeof ReadyPlanStepBuilder.infer;

const ReadyPlanDeclaredStep = ReadyPlanStepBuilder.or(ReadyPlanIncludeStep);
type ReadyPlanDeclaredStep = typeof ReadyPlanDeclaredStep.infer;

export const isActionStep = (
  step: ReadyPlanDeclaredStep,
): step is ReadyPlanActionStep => "plugin" in step;

export const isIncludeStep = (
  step: ReadyPlanDeclaredStep,
): step is ReadyPlanIncludeStep => "include" in step;

// A curated ready-made plan declared in TypeScript with definePlan.
export const ReadyPlanDeclared = type({
  "+": "reject",
  handle: "string > 0",
  description: "string > 0",
  when: "string > 0",
  guidance: "string > 0",
  "whenSaved?": WhenSaved,
  steps: ReadyPlanDeclaredStep.array().atLeastLength(1),
  "takeDown?": { "+": "reject", plugin: "string > 0", action: "string > 0" },
  "firstRun?": "string > 0",
});
export type ReadyPlanDeclared = typeof ReadyPlanDeclared.infer;

export const ReadyPlanBuilder = type({
  "+": "reject",
  runs: "'plan'",
  handle: "string > 0",
  description: "string > 0",
  when: "string > 0",
  guidance: "string > 0",
  "whenSaved?": WhenSaved,
  steps: ReadyPlanStepBuilder.array().atLeastLength(1),
  "takeDown?": { "+": "reject", plugin: "string > 0", action: "string > 0" },
  "firstRun?": "string > 0",
});
export type ReadyPlanBuilder = typeof ReadyPlanBuilder.infer;

export const DirectorPlugin = type({
  "+": "reject",
  handle: "string > 0",
  description: "string > 0",
  when: "string > 0",
  "label?": "string > 0",
  "facts?": { "[string]": "string > 0" },
  "values?": { "[string]": ValueDeclaration },
  runs: "'director'",
  "starters?": { "[string]": "string > 0" },
  // The module whose default export is the plugin's ValuesCheck.
  "checks?": "string > 0",
  agents: type({ "[string]": AgentBuilder }).default(() => ({})),
  "appStarters?": { "[string]": AppStarter },
  "design?": DesignBuilder,
  credentials: Credentials.default(() => ({})),
  "pluginSettings?": "string > 0",
  "toggleable?": "true",
  actions: type({ "[string]": "object" }).default(() => ({})),
  plans: ReadyPlanDeclared.array().default(() => []),
});
export type DirectorPlugin = typeof DirectorPlugin.infer;

type PluginInput = Omit<
  typeof DirectorPlugin.inferIn,
  "runs" | "actions" | "agents" | "credentials" | "plans"
> & {
  actions?: Record<string, object>;
  agents?: Record<string, typeof AgentBuilder.inferIn>;
  credentials?: typeof Credentials.inferIn;
  plans?: readonly PlanInput[];
};

type PlanStepApprovalInput = Omit<
  typeof PlanStepApprovalWrite.inferIn,
  "of"
> & {
  of: readonly string[];
};

type PlanActionStepInput = Omit<
  typeof ReadyPlanActionStep.inferIn,
  "requires" | "approval"
> & {
  requires?: readonly string[];
  approval?: PlanStepApprovalInput;
};

type PlanOutcomeStepInput = Omit<
  typeof ReadyPlanOutcomeStep.inferIn,
  "requires" | "approval"
> & {
  requires?: readonly string[];
  approval?: PlanStepApprovalInput;
};

type PlanStepInput =
  | PlanActionStepInput
  | PlanOutcomeStepInput
  | typeof ReadyPlanIncludeStep.inferIn;

type PlanInput = Omit<typeof ReadyPlanDeclared.inferIn, "steps"> & {
  steps: readonly PlanStepInput[];
};

/** Composes another ready-made plan's steps into a plan without cross-plugin imports. */
export const includePlan = (plan: string): ReadyPlanIncludeStep => ({
  include: plan,
});

/** Defines a typed, composable ready-made plan. */
export function definePlan<const T extends PlanInput>(plan: T): T {
  return plan;
}

/** Defines a Builder plugin in TypeScript. */
export function definePlugin<const T extends PluginInput>(
  plugin: T,
): T & { readonly runs: "director" } {
  return { ...plugin, runs: "director" };
}
