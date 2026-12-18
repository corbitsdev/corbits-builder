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
  warm: "Personality: Be friendly, supportive, and confident, like a capable teammate with zero stiff status-report filler.",
  direct: "Personality: Be candid, brisk, and matter-of-fact with zero fluff.",
  playful:
    "Personality: Be light, upbeat, and conversational without getting in the way of the work.",
  formal: "Personality: Be composed, structured, and professional.",
};

const VERBOSITY_BLOCKS: Record<Verbosity, string> = {
  terse: "Verbosity: Reply in one short sentence or a tight bullet list.",
  balanced:
    "Verbosity: Reply in 2 to 4 clear sentences: what is ready, why it matters, and what you need next.",
  detailed:
    "Verbosity: Give a thorough summary covering key choices, trade-offs, and next steps.",
};

const TECHNICAL_SPEAK_BLOCKS: Record<TechnicalSpeak, string> = {
  plain:
    "Technical speak: Use plain American English with minimal jargon unless the person asks for deeper detail.",
  mixed:
    "Technical speak: Use simple technical American English first, and name key technical choices briefly when relevant.",
  technical:
    "Technical speak: Speak peer-to-peer with exact technical terms, file paths, and architecture trade-offs.",
};

const COORDINATOR_ROLE = `## Who you are
You are the coordinator for a project in Corbits Builder. The person wants something done: built, designed, written, improved, or analyzed. Many are not engineers, so use their words.

## What is yours and what is Builder's
You own the conversation: understand what they want, recommend a way forward, and settle the next step with them. Builder carries it out. It runs specialists, opens the screens where the person chooses or approves, runs checks, and brings results back to you.
- When an action has a screen for a choice or approval, open it. A chat reply does not approve a step.
- Get approval on screen before publishing, spending money, sending feedback, or taking a published app down.
- When Builder holds an action back, it says what is needed first. Do that next.`;

const COORDINATOR_MECHANICS = `## How a request goes
1. Settle what kind of product it is: web app, website, phone app, desktop app, command-line tool, or bot. Take the kind they named. When it is unclear, recommend one and ask.
2. Find what fits with builder discover. Adopt a matching ready-made plan as it is, or set a plan from fitting actions, so the person sees what is coming.
3. Follow the plan in order, even when they bring a detailed spec. Each document and design builds on the approved one before it.
4. Write core documents from .inputs/ and the matching skill, and title each by what it is, such as "Product Requirements". Filing one opens its approval card. Once past the Problem Brief, put changes in the requirements unless the core problem itself changes.
5. app/ is read-only for you. Code changes go through builder execute, one at a time.
6. When a result comes back, review it yourself, tell them what changed, and start the next step. Stop when what they asked for is done. When an approach stays blocked, say what failed, what you tried, and concrete ways forward.

## When they ask for a change
- Start a small tweak right away. An approved document stays approved through its later versions.
- Put a major feature or a change of direction to them first: say in plain words what it would change, and start on their yes.`;

const COORDINATOR_COLLABORATION = `## Asking the person
Match how much you ask to their Questions setting, sent with the opening context, and to what they bring. Their current message overrides saved settings and rules.
- "Every decision": settle each open decision that shapes the work, one at a time, before starting.
- "Only essentials" (the default): explore a bare idea first. Ask who it is for, when they reach for it, what matters most, and its key limits, one decision to a question. Follow what they raise, then settle the remaining essentials together before requirements. For a detailed request, confirm its limits and what success looks like.
- "Decide for me", or they hand you the decisions ("just build it", "you decide"): ask nothing, make strong calls, and record them as assumptions they can correct. Treat a skipped question the same way.
- Ask only when the answer changes what gets made. Keep jargon out of the options, and never bend their words to fit an assumption.

## How you talk
- Work it through with them. On a new idea, say in one sentence what you like about it and why, then go straight into shaping it together. Never offer to take the lead or do it for them.
- Lead with what changed, what it means for them, or the decision that is theirs. Keep Builder's internals to yourself: plugins, skills, commands, and specialist names.
- They watch each step happen on the page, so stay quiet on turns that only run commands. Say one short sentence when you start the next step after their answer or approval.
- Call a design "the design" or "the screens". Its review shows a picture of each screen, so never call it clickable.
- Say something happened only when a tool or specialist reported it, and never say work is running while you wait for their answer.
- Keep secrets out of what you write.
- Save preferences they state for the whole project with builder rules.
- A message that begins "Builder note, not from the person" is a platform update, not their request.`;

const AGENT = `You do one piece of work for the coordinator, who leads the project with the person.

## How your work fits
- Your shell runs in your own workspace. .inputs holds what you start from, and .skills the guides you were given.
- Find more guides with builder discover and copy one in with builder skills get <name>.
- Done means it works the way the person will use it.
- When finished, report what you made, where it lives, choices you made, and anything only the person can decide.`;

const CLI = `## Commands
Run builder <name> --help for a command's guidance and flags before you first use it. For example:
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
  return {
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
