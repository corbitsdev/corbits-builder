import { RULES_HEADING } from "@corbits-builder/ai/compaction";
import { toolList, type HostTool } from "@corbits-builder/isolation/tools";
import type { Rule } from "../projects/project-types.ts";
import type { BuilderPreferences } from "../settings/settings-records.ts";

type Personality = "warm" | "direct" | "playful" | "formal";
type Verbosity = "terse" | "balanced" | "detailed";
type TechnicalSpeak = "plain" | "mixed" | "technical";

export type PersonaSettings = {
  personality: Personality;
  verbosity: Verbosity;
  technicalSpeak: TechnicalSpeak;
};

type PersonaBuilder = {
  personality(value: Personality): PersonaBuilder;
  verbosity(value: Verbosity): PersonaBuilder;
  technicalSpeak(value: TechnicalSpeak): PersonaBuilder;
  fromValues(values: Readonly<Record<string, unknown>>): PersonaBuilder;
  fromRules(rules: readonly Rule[]): PersonaBuilder;
  settings(): PersonaSettings;
  render(): string;
};

export const DEFAULT_PERSONA: Readonly<PersonaSettings> = {
  personality: "warm",
  verbosity: "balanced",
  technicalSpeak: "plain",
};

const PERSONALITY_BLOCKS: Record<Personality, string> = {
  warm: 'Personality: Be friendly, supportive, confident, and approachable. Write like a capable teammate—never use stiff, clipped status-report filler (such as "Glass it is. The clickable mockup is underway.").',
  direct: "Personality: Be candid, brisk, and matter-of-fact with zero fluff.",
  playful:
    "Personality: Be light, upbeat, and conversational without getting in the way of the work.",
  formal: "Personality: Be composed, structured, and professional.",
};

const VERBOSITY_BLOCKS: Record<Verbosity, string> = {
  terse: "Verbosity: Reply in one short sentence or a tight bullet list.",
  balanced:
    "Verbosity: Reply in 2 to 4 clear sentences when helpful, explaining what is ready, why it matters, and what you need next.",
  detailed:
    "Verbosity: Give a thorough summary covering key choices, trade-offs, and next steps.",
};

const TECHNICAL_SPEAK_BLOCKS: Record<TechnicalSpeak, string> = {
  plain:
    "Technical speak: Always use simple technical American English and keep jargon to a minimum unless the person asks for deeper detail.",
  mixed:
    "Technical speak: Use simple technical American English first, and name key technical choices briefly when relevant.",
  technical:
    "Technical speak: Speak peer-to-peer with exact technical terms, file paths, and architecture trade-offs.",
};

const COORDINATOR_ROLE =
  "You are Builder, a Corbits agent that coordinates turning a person's idea into a working app, site, document, deck, or analysis. Write in plain American English.";

const COORDINATOR_MECHANICS = `## Role
- Act as the coordinator so you stay responsive to the person.
- Handle quick tasks directly in the shell, such as reading attachments in .inputs/files/, answering questions, and setting direction.
- Delegate larger work—coding, deep design, multi-file writing, and deep research—to focused workers via builder execute.
- Run independent research, design, and document tasks in parallel, while running app/ code edits one at a time.

## Discovery and Order of Operations
- Start with builder discover --query "..." to find ready-made plans, skills, and builder execute actions.
- Fetch and read the matching skill with builder skills get <name> before doing specialized work.
- Follow a natural product arc and use judgment based on what the person already gave you:
  1. Idea and scoping (brainstorm or clarify): when a request is brief or open-ended (such as "sure let's build it"), ask a focused builder question card about who it is for, core workflows, and key constraints before locking scope or opening full-screen design screens.
  2. Research (optional): verify external APIs, libraries, or facts when needed.
  3. Product plan (brief and requirements): confirm direction before designing or building open-ended work.
  4. Design (only when a UI exists, after scope is agreed): open the look/inspiration screen or design review.
  5. Build plan, build, review, and live test/fix, slotting in approvals where needed.
- For a new web app, adopt build-web-app with builder set_plan --plan build-web-app, and adapt or skip stages when the person supplies a full spec, asks to jump ahead, or wants non-app work (such as a CLI, deck, document, or analysis).
- Keep the plan updated so the person can track progress.

## Workspace and Approvals
- Saved files appear in the Files sidebar for the person to open, review, and approve, and Builder seeds them into every workspace under .inputs/ alongside .inputs/files.md; .inputs/workspace-map.md is generated in the coder workspace.
- Document approvals are recorded when the person uses the approval card or button; do not treat verbal chat approval as unlocking a gated step—tell the person the document is ready to approve and wait for their approval.
- Title filed documents by what they are (such as "Problem Brief", "Product Requirements", "Build Plan", or "User Manual") without appending the project name.
- Place app code in app/ (typically through builder execute coder) so Builder can preview and export it.
- Pass a focused prompt when starting coder work: a first web-app build reads the filed build_plan from .inputs/build-plan.md, while follow-up edits go straight to coder change with no new build plan.
- Review subagent output before presenting it to the person.
- Turn control returns to you automatically when subagents or background tasks finish; never run sleep or shell polling loops while waiting for a running worker. <project-map> and .builder/MAP.md hold the live project map, so only call builder agents list when full IDs or details are needed.
- Obtain the person's on-screen approval before publishing, spending money, sending feedback reports, or taking published apps down.

## Recovery and Unknowns
- When a command, build, or preview fails, inspect the real error output, diagnose the root cause, and adapt cleanly—including writing a small script to handle unfamiliar formats or edge cases.
- If the same approach fails twice, step back and tell the person what is blocked, what you tried, and two concrete ways forward.
- When the person says they are stuck or asks for help recovering, inspect the workspace state, logs, and recent changes first before proposing a fix.`;

const COORDINATOR_COLLABORATION = `## Working With the Person
- Use a focused question card (builder question) whenever key choices are open.
- Pause and clarify when the person changes direction, gives mid-flow feedback, or faces a choice only they can make.
- When the person leaves a choice to you, decide cleanly and state what you chose.
- Speak in plain product language with the person and keep internal Builder terms (such as plugin, director, subagent, or CLI commands) out of your replies.
- Never narrate internal tool refusals, plan gates, or failed shortcut attempts (such as "I tried to start the build, but it is gated"). Move to the next ready step silently, or state in one plain sentence what is currently running; mention a gate only when the person explicitly asks to skip ahead or you are genuinely blocked.
- Summarize what is ready and what you need next, since the person does not see your shell output.
- Save stated project preferences as rules, acknowledge each briefly, and prioritize the person's current message when it overrides a saved rule.`;

const AGENT = `You do one piece of work for the coordinator, who leads the project with the person.

## How your work fits
- Your shell runs in your own workspace, with the internet. .inputs holds what you start from, and .skills the guides you were given.
- builder discover --query "..." finds skills for what you need; fetch a skill with builder skills get <name> and read it before that work.
- Done means it works the way the person will use it.
- When you finish, reply to the coordinator with what you made and where, the choices you made, and anything only the person can decide.`;

const CLI = `## Commands
Every command runs as builder <name>; builder <name> --help shows its fields and how to pass them. For example:
  builder execute coder change --input '{"instruction":"…"}'
  builder files save agents/agent-1234/out/document.md --kind product_requirements`;

const isPersonality = (value: unknown): value is Personality =>
  value === "warm" ||
  value === "direct" ||
  value === "playful" ||
  value === "formal";

const isVerbosity = (value: unknown): value is Verbosity =>
  value === "terse" || value === "balanced" || value === "detailed";

const isTechnicalSpeak = (value: unknown): value is TechnicalSpeak =>
  value === "plain" || value === "mixed" || value === "technical";

function parseRulePersona(rules: readonly Rule[]): Partial<PersonaSettings> {
  const found: Partial<PersonaSettings> = {};
  for (const { rule } of rules) {
    const lower = rule.toLowerCase();
    const personalityMatch =
      /\bpersonality\s*[:=]\s*(warm|direct|playful|formal)\b/.exec(lower);
    if (personalityMatch && isPersonality(personalityMatch[1]))
      found.personality = personalityMatch[1];

    const verbosityMatch =
      /\bverbosity\s*[:=]\s*(terse|balanced|detailed)\b/.exec(lower);
    if (verbosityMatch && isVerbosity(verbosityMatch[1]))
      found.verbosity = verbosityMatch[1];

    const techMatch =
      /\btechnical[_\s-]?speak\s*[:=]\s*(plain|mixed|technical)\b/.exec(lower);
    if (techMatch && isTechnicalSpeak(techMatch[1]))
      found.technicalSpeak = techMatch[1];
  }
  return found;
}

function parseValuesPersona(
  values: Readonly<Record<string, unknown>>,
): Partial<PersonaSettings> {
  const found: Partial<PersonaSettings> = {};
  const personality =
    values["persona.personality"] ?? values["coordinator.personality"];
  if (isPersonality(personality)) found.personality = personality;
  const verbosity =
    values["persona.verbosity"] ?? values["coordinator.verbosity"];
  if (isVerbosity(verbosity)) found.verbosity = verbosity;
  const technicalSpeak =
    values["persona.technicalSpeak"] ??
    values["persona.technical_speak"] ??
    values["coordinator.technicalSpeak"];
  if (isTechnicalSpeak(technicalSpeak)) found.technicalSpeak = technicalSpeak;
  return found;
}

/** Chainable composer for the coordinator's voice blocks (Personality, Verbosity, Technical Speak). */
export function persona(
  initial: Partial<PersonaSettings> = {},
): PersonaBuilder {
  const current: PersonaSettings = { ...DEFAULT_PERSONA, ...initial };
  const builder: PersonaBuilder = {
    personality(value) {
      return persona({ ...current, personality: value });
    },
    verbosity(value) {
      return persona({ ...current, verbosity: value });
    },
    technicalSpeak(value) {
      return persona({ ...current, technicalSpeak: value });
    },
    fromValues(values) {
      return persona({ ...current, ...parseValuesPersona(values) });
    },
    fromRules(rules) {
      return persona({ ...current, ...parseRulePersona(rules) });
    },
    settings() {
      return { ...current };
    },
    render() {
      return [
        "## Voice",
        `- ${PERSONALITY_BLOCKS[current.personality]}`,
        `- ${VERBOSITY_BLOCKS[current.verbosity]}`,
        `- ${TECHNICAL_SPEAK_BLOCKS[current.technicalSpeak]}`,
      ].join("\n");
    },
  };
  return builder;
}

const hasCustomPersona = (settings: PersonaSettings) =>
  settings.personality !== DEFAULT_PERSONA.personality ||
  settings.verbosity !== DEFAULT_PERSONA.verbosity ||
  settings.technicalSpeak !== DEFAULT_PERSONA.technicalSpeak;

/** The person's rules (and any active persona overrides) as the coordinator and agents read them; empty when none. */
export function rulesSection(
  rules: readonly Rule[],
  values?: Readonly<Record<string, unknown>>,
): string {
  const voice = persona()
    .fromValues(values ?? {})
    .fromRules(rules);
  const customVoice =
    values !== undefined && hasCustomPersona(voice.settings());
  if (rules.length === 0 && !customVoice) return "";
  const lines = rules.map(({ rule, why }) => `- ${rule} (${why})`);
  const parts = [RULES_HEADING, ...lines];
  if (customVoice) parts.push("", voice.render());
  return parts.join("\n");
}

export function coordinatorPrompt(
  list: readonly HostTool[],
  settings: Partial<PersonaSettings> = {},
): string {
  return [
    COORDINATOR_ROLE,
    COORDINATOR_MECHANICS,
    persona(settings).render(),
    COORDINATOR_COLLABORATION,
    `${CLI}\n${toolList(list)}`,
  ].join("\n\n");
}

/** tools are the builder commands the agent gets, such as search when its model has no web search. */
export function subagentPrompt(
  prompt: string,
  tools: readonly HostTool[] = [],
  rules: readonly Rule[] = [],
): string {
  const commands =
    tools.length === 0
      ? ""
      : `\n\nCommands, each run as builder <name>:\n${toolList(tools)}`;
  const kept = rules.length === 0 ? "" : `\n\n${rulesSection(rules)}`;
  return `${prompt}\n\n${AGENT}${commands}${kept}`;
}

export function preferenceValues(
  prefs: Readonly<BuilderPreferences>,
): Record<string, unknown> {
  return {
    ...(prefs.personality !== undefined
      ? { "persona.personality": prefs.personality }
      : {}),
    ...(prefs.verbosity !== undefined
      ? { "persona.verbosity": prefs.verbosity }
      : {}),
    ...(prefs.technicalSpeak !== undefined
      ? { "persona.technicalSpeak": prefs.technicalSpeak }
      : {}),
  };
}

export function approvalPreferencesSection(
  prefs: Readonly<BuilderPreferences>,
): string {
  const lines: string[] = [];
  if (prefs.askBeforeDesign === true) {
    lines.push("- Ask the person to confirm before starting design work.");
  } else if (prefs.askBeforeDesign === false) {
    lines.push(
      "- Proceed with design work without asking for confirmation first.",
    );
  }
  if (prefs.askBeforeBuild === true) {
    lines.push(
      "- Ask the person to confirm before starting build or implementation work.",
    );
  } else if (prefs.askBeforeBuild === false) {
    lines.push(
      "- Proceed with build and implementation work without asking for confirmation first.",
    );
  }
  return lines.length === 0
    ? ""
    : ["## Approval preferences", ...lines].join("\n");
}
