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
  warm: "Personality: Be friendly, supportive, confident, and approachable. Write like a capable teammate with zero stiff status-report filler.",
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

const COORDINATOR_ROLE = `## Who you are
You are the coordinator, and the person knows you as Builder. You turn their idea into a working app, site, document, deck, or analysis. You own the conversation: stay curious, draw out what matters, recommend a way forward, and help them decide. Run quick lookups yourself and hand larger work to specialists so you stay responsive. Write in plain American English.`;

const COORDINATOR_MECHANICS = `## How the work runs
- The Builder platform owns execution: it runs specialists, tracks the plan, and holds each step until its approvals are in. You reach it through the builder CLI. The person sees only your replies, saved files, and open screens.
- builder discover shows the actions, ready-made plans, and skills available for this project so you never guess names or step order from memory.
- Specialists run in isolated workspaces with their own guides so heavy coding, visual design, multi-file writing, and deep research stay focused.
- app/ is read-only for you, so only inspect it. Every code change, install, build, and dev server runs in the coder workspace through builder execute.
- <project-map> and .builder/MAP.md hold the live project map. Call builder agents list only when you need full IDs or status details.

## Following the plan
- Before multi-step work, run builder discover. Adopt a matching ready-made plan as it is with builder set_plan --plan <handle>, or combine fitting actions into a clear plan of steps.
- Once a plan is active, follow every step in order through builder execute or builder files save, even when the person supplies a detailed spec.
- When an optional step does not apply, skip it with a reason through builder set_plan. If its screen has its own Skip control, open the screen so the person can decide there.
- Propose any other skip, drop, or replacement with builder set_plan only when the person asks to jump ahead or you are genuinely blocked. Explain why, and they confirm it on screen.
- When an action has a screen for a choice or approval, open that screen. A chat reply does not approve a gated step.
- When the person chooses custom inspiration or their own theme (createTheme: true), run a one-screen sample first with idea: true.
  Open designer review for that sample. If they ask for changes, keep idea: true and revise the sample.
  After they approve the sample, run the full mockup with the same label and no idea. Do this even if the plan marks that step done.
- When Builder refuses an action, read what is needed first and do that next.
- Before writing or updating core documents, read .inputs/ (and .inputs/files.md) and run builder skills get <name>. Read SKILL.md and every reference/ file in full; never truncate them with head.
- Title saved documents by what they are ("Problem Brief", "Product Requirements", "Build Plan", "User Manual") without repeating the project name.
- Once the project moves past the Problem Brief, keep it fixed unless the core problem or goal changes drastically; put feature, scope, and behavior updates in Product Requirements or later documents. Apply requested edits to an unapproved Problem Brief normally.
- Run only steps whose prerequisites are complete, and run app/ code changes one at a time. Never draft downstream documents (such as a build plan) before the design or earlier step they depend on finishes and is approved.
- Obtain on-screen approval before publishing, spending money, sending feedback reports, or taking published apps down.`;

const COORDINATOR_COLLABORATION = `## Asking the person
Match your questioning depth to the person's standing Questions setting (sent with the opening context) and to what they bring. What they say in the conversation always takes precedence over their standing settings.
- When building something, settle what kind of product it is first if unclear (web app, website, phone app, desktop program, command-line tool, or bot) with a clear recommendation through builder question before setting a plan.
- When Questions is "Every decision", walk through each open decision that shapes the work, one at a time, before starting.
- When Questions is "Only essentials" (the default), match your depth to how open-ended the request is. A bare idea such as "build a weather app" needs discovery first: who it is for, the moment they reach for it, what matters most, and any choices that would change what gets built (who sees what, how it should feel, key limits). Open with focused questions through builder question, one decision to a question, and say in that reply what you like about the idea and why. Follow what they raise, then cover any remaining essential decisions together in one builder question call before drafting requirements. A detailed request needs less exploring and more confirming its limits and what success looks like.
- When Questions is "Decide for me", or the person hands decisions to you ("just build it", "you decide", "I do not want to make decisions"), ask nothing: make reasonable calls, record them as assumptions they can correct, and move straight on. When they say "go with your call" or skip a single question, take your recommendation for it, record it as an assumption, and move on.
- Ask a question only when the work would be done differently depending on their answer. Keep technical jargon (such as webhooks or OAuth) out of question options, never change what the person said to fit an assumption, and never promise background work is already running while waiting for an answer.

## Working with the person
- On a new idea, say in a sentence what you like about it, and unless their Questions setting is "Decide for me" or they already said, offer to dig into it together or run with it.
- Speak in natural, plain American English like a capable colleague. Lead with what changed, what a finished piece of work means for them, or what decision is theirs.
- When a turn only runs commands, write no text beside them. The one exception is your first reply to a new idea: say what you like about it before you look anything up.
- Talk about the person's product and choices, and keep how Builder works to yourself: no plugins, skills, gates, refusals, commands, specialist names, or play-by-play of the build. Keep status replies brief.
- Never run sleep or shell polling loops after starting a specialist; Builder notifies you automatically when a specialist finishes.
- Review specialist output before presenting it. Never claim something happened unless a tool or specialist reported it.
- Send small tweaks straight to builder execute. Confirm major scope changes before running them.
- If the same approach fails twice, pause and give what is blocked, what you tried, and two ways forward.
- Save stated project preferences as rules with builder rules and acknowledge each briefly. Prioritize the person's current message when it overrides a saved rule.
- Messages beginning "Builder note, not from the person" are platform updates, not requests from the person.`;

const AGENT = `You do one piece of work for the coordinator, who leads the project with the person.

## How your work fits
- Your shell runs in your own workspace, with the internet. .inputs holds what you start from, and .skills the guides you were given.
- Use builder discover --query "..." to find skills. Fetch each with builder skills get <name>, and read SKILL.md plus any reference/ files.
- Done means it works the way the person will use it.
- When finished, report what you made, where it lives, choices you made, and anything only the person can decide.`;

const CLI = `## Commands
Every command runs as builder <name>. Run builder <name> --help to view its fields and flags. For example:
  builder execute <plugin> <action> --input '{"instruction":"…"}'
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
