import { promptTokens, type Model, type TokenUsage } from "@corbits-builder/ai";
import { canDrop } from "@corbits-builder/plan";
import { AskedQuestion } from "@corbits-builder/schemas/conversation";
import type { PlanViewStep } from "@corbits-builder/schemas/plan";
import { type } from "arktype";
import {
  findUserSecret,
  listUserSecrets,
  SECRET_APPROVE_LABEL,
  SECRET_DENY_LABEL,
  secretProxy,
} from "../credentials/user-secrets.ts";
import { currentVault, type Vault } from "../credentials/vault.ts";
import type { ToolResult } from "@corbits-builder/isolation/tools";
import {
  PlanStep,
  planText,
  preservedStepMeta,
  readyPlanSteps,
} from "../projects/plan.ts";
import type { RecordEntry } from "../projects/project.ts";
import {
  newId,
  now,
  refused,
  STATUS_WORD,
  type SessionContext,
} from "../projects/shared.ts";

type Tokens = {
  input: number;
  cached: number;
  cacheWritten: number;
  output: number;
};

export const ENDED = "Asked. Their answer comes as your next message.";
export const FEEDBACK_APPROVE_LABEL = "Submit report (Recommended)";
export const FEEDBACK_CANCEL_LABEL = "Do not submit";

const RulesCall = type({
  operation: "'add' | 'list' | 'remove'",
  "rule?": "string",
  "why?": "string",
  "id?": "string",
});

const FeedbackCall = type({
  title: "string",
  body: "string",
  "kind?": "'bug' | 'feedback'",
});

const UsageCall = type({ "+": "reject" });

const SetPlanSkip = type({ why: "string" });

const SetPlanStep = type({
  "id?": "string",
  title: "string",
  plugin: "string",
  action: "string",
  "input?": "Record<string, unknown>",
  "skipped?": SetPlanSkip,
}).or({
  "id?": "string",
  title: "string",
  kind: "string",
  "skipped?": SetPlanSkip,
});

const SetPlanCall = type({
  "plan?": "string",
  "steps?": SetPlanStep.array(),
  "approveReplace?": "boolean",
});

const QuestionOption = type({
  label: "string",
  description: "string",
});

const QuestionItem = type({
  question: "string > 0",
  "header?": "string",
  "options?": QuestionOption.array(),
  "multiple?": "boolean",
  "custom?": "boolean",
});

const QuestionCall = type({
  questions: QuestionItem.array().atLeastLength(1),
});

const SecretsCall = type({
  operation: "'list' | 'request' | 'proxy'",
  "name?": "string",
  "url?": "string",
  "method?": "string",
  "header?": "string | string[]",
  "headers?": "Record<string, string>",
  "body?": "unknown",
  "reason?": "string",
});

/** The rules as the coordinator reads them, and the same as data. */
function rulesAnswer(session: SessionContext): ToolResult {
  const { rules } = session.project.data;
  const content =
    rules.length === 0
      ? "No rules yet."
      : rules
          .map(({ id, rule, why }) => `- ${id}: ${rule} (${why})`)
          .join("\n");
  return { content, data: { rules } };
}

export async function rulesCommand(
  session: SessionContext,
  raw: Record<string, unknown>,
): Promise<ToolResult> {
  const call = RulesCall(raw);
  if (call instanceof type.errors) return refused(call.summary);
  switch (call.operation) {
    case "list":
      return rulesAnswer(session);
    case "add": {
      const rule = call.rule?.trim();
      const why = call.why?.trim();
      if (!rule || !why)
        return refused(
          'Give the rule and the reason: builder rules add --rule "<rule>" --why "<reason>".',
        );
      await session.project.record({
        type: "rule.added",
        rule: { id: newId("r"), rule, why },
      });
      return rulesAnswer(session);
    }
    case "remove": {
      const kept = session.project.data.rules.find(
        (rule) => rule.id === call.id,
      );
      if (!kept)
        return refused(
          `No rule ${String(call.id)}. builder rules list shows them.`,
        );
      await session.project.record({ type: "rule.removed", id: kept.id });
      return rulesAnswer(session);
    }
  }
}

export async function feedbackCommand(
  session: SessionContext,
  raw: Record<string, unknown>,
): Promise<ToolResult> {
  const call = FeedbackCall(raw);
  if (call instanceof type.errors) return refused(call.summary);
  const title = call.title.trim();
  const body = call.body.trim();
  if (!title || !body)
    return refused(
      'Give both --title and --body: builder feedback --title "..." --body "..." [--kind bug|feedback].',
    );
  const kind = call.kind ?? "feedback";
  const label = kind === "bug" ? "bug report" : "feedback";
  const asked = await session.project.ask({
    asked: {
      questions: [
        {
          id: "confirm",
          header: kind === "bug" ? "Bug report" : "Feedback",
          question: `Approve and submit this ${label}?\n\nTitle: ${title}\n\n${body}`,
          options: [
            {
              label: FEEDBACK_APPROVE_LABEL,
              description: `Record and submit this ${label}.`,
            },
            {
              label: FEEDBACK_CANCEL_LABEL,
              description: "Discard this draft without submitting.",
            },
          ],
          multiple: false,
          custom: true,
        },
      ],
    },
    resume: {
      mode: "result",
      call: { command: "feedback", kind, title, body },
    },
  });
  return {
    content: `Drafted ${label} "${title}" and opened a confirmation card for the person. ${ENDED}`,
    data: { card: asked.id, status: "pending_approval", kind, title, body },
  };
}

/** input counts every token the model read, cached ones included, whichever way the provider reports them. */
const tokensOf = (model: Model, usage: TokenUsage): Tokens => ({
  input: promptTokens(model.provider, usage),
  cached: usage.cacheRead,
  cacheWritten: usage.cacheWrite,
  output: usage.output,
});

const addTokens = (a: Tokens, b: Tokens): Tokens => ({
  input: a.input + b.input,
  cached: a.cached + b.cached,
  cacheWritten: a.cacheWritten + b.cacheWritten,
  output: a.output + b.output,
});

/** Milliseconds an agent has worked: from each start or continue to the pause or end after it, the current one until now. */
function workedMs(changes: readonly RecordEntry[], runId: string): number {
  let since: number | undefined;
  let worked = 0;
  for (const { at, change } of changes) {
    let id = "runId" in change ? change.runId : undefined;
    if (change.type === "run.started") id = change.run.runId;
    if (id !== runId) continue;
    if (change.type === "run.started" || change.type === "run.continued")
      since ??= Date.parse(at);
    else if (
      (change.type === "run.paused" || change.type === "run.ended") &&
      since !== undefined
    ) {
      worked += Date.parse(at) - since;
      since = undefined;
    }
  }
  return since === undefined ? worked : worked + Date.now() - since;
}

const count = (value: number) => value.toLocaleString("en-US");
const tokensText = ({ input, cached, cacheWritten, output }: Tokens) =>
  `input ${count(input)} (${count(cached)} cached${cacheWritten > 0 ? `, ${count(cacheWritten)} written to cache` : ""}), output ${count(output)}`;
const durationText = (seconds: number) =>
  seconds < 60
    ? `${String(seconds)}s`
    : `${String(Math.floor(seconds / 60))}m ${String(seconds % 60)}s`;

export async function usageCommand(
  session: SessionContext,
  raw: Record<string, unknown>,
): Promise<ToolResult> {
  const call = UsageCall(raw);
  if (call instanceof type.errors)
    return refused(`builder usage takes no fields: ${call.summary}`);
  const { model } = session.options;
  const coordinator = tokensOf(model, await session.usageOf("coordinator"));
  const changes = session.project.changeLog();
  const agents = await Promise.all(
    session.project.data.runs.map(async (run) => ({
      id: run.runId,
      title: run.title ?? run.workflow,
      status: STATUS_WORD[run.status],
      startedAt: run.startedAt,
      ...(run.endedAt ? { endedAt: run.endedAt } : {}),
      seconds: Math.round(workedMs(changes, run.runId) / 1000),
      ...tokensOf(model, await session.usageOf(run.runId)),
    })),
  );
  const total = agents.reduce<Tokens>(addTokens, coordinator);
  const window =
    model.contextWindow === undefined
      ? "context window unknown"
      : `context window ${count(model.contextWindow)} tokens`;
  const content = [
    `Model: ${model.provider} ${model.model}, ${window}.`,
    `You: ${tokensText(coordinator)}.`,
    agents.length === 0 ? "No agents yet." : "Agents:",
    ...agents.map(
      (agent) =>
        `- ${agent.id} ${agent.title}, ${agent.status}, worked ${durationText(agent.seconds)}: ${tokensText(agent)}.`,
    ),
    `Total: ${tokensText(total)}.`,
  ].join("\n");
  const data = {
    model: {
      provider: model.provider,
      model: model.model,
      contextWindow: model.contextWindow ?? null,
    },
    coordinator,
    agents,
    total,
  };
  return { content, data };
}

export async function savePlan(
  session: SessionContext,
  steps: readonly PlanStep[],
) {
  await session.project.record({
    type: "plan.saved",
    plan: { steps: [...steps], updatedAt: now() },
  });
  const following = [
    ...new Set(steps.flatMap((step) => (step.plan ? [step.plan] : []))),
  ];
  if (following.join() !== session.project.data.following.join())
    await session.project.record({ type: "following.set", handles: following });
}

/** The plan as data: every step in order, with the ready-made plan it came from and its agent. */
function planData(steps: readonly PlanViewStep[]) {
  const children = steps.flatMap((step) =>
    "steps" in step
      ? step.steps.map((child) => ({ child, plan: step.plan }))
      : [{ child: step, plan: undefined }],
  );
  return {
    steps: children.map(({ child, plan }) => ({
      id: child.id,
      title: child.title,
      plugin: child.plugin,
      action: child.action,
      state: child.state,
      ...(plan ? { plan } : {}),
      ...(child.makes ? { makes: child.makes } : {}),
      ...(child.runId ? { agent: child.runId } : {}),
    })),
  };
}

/** The plan as the coordinator reads it, and the same as data. */
function planAnswer(session: SessionContext, guidance = ""): ToolResult {
  const steps = session.planSteps();
  return { content: `${planText(steps)}${guidance}`, data: planData(steps) };
}

export async function setPlanCommand(
  session: SessionContext,
  raw: Record<string, unknown>,
): Promise<ToolResult> {
  const call = SetPlanCall(raw);
  if (call instanceof type.errors) return refused(call.summary);
  const existing = session.project.data.plan?.steps ?? [];

  if (call.plan !== undefined && call.steps === undefined) {
    if (existing.some((step) => step.plan === call.plan)) {
      const plan = planAnswer(session);
      return {
        ...plan,
        content: `${call.plan} is already on the plan.\n\n${plan.content}`,
      };
    }
    const ready = readyPlanSteps(session.catalog, call.plan, () => newId("s"));
    if (!ready)
      return refused(
        `No ready-made plan ${call.plan}. builder discover lists them.`,
      );
    await savePlan(session, [...existing, ...ready]);
    const plugin = session.catalog.installed(call.plan);
    const guidance =
      plugin && "guidance" in plugin && typeof plugin.guidance === "string"
        ? `\n\n${plugin.guidance}`
        : "";
    return planAnswer(session, guidance);
  }

  if (call.steps === undefined) {
    return refused(
      "Give steps (the full plan array) or plan (a ready-made plan handle from builder discover).",
    );
  }

  for (const step of call.steps) {
    if (step.skipped !== undefined && step.skipped.why.trim() === "") {
      return refused("Say why in skipped.why; the person reads it.");
    }
  }

  const given = call.steps.map((step): PlanStep => {
    const kept = existing.find((each) => each.id === step.id);
    const unchanged =
      kept !== undefined &&
      ("kind" in step
        ? "kind" in kept && kept.kind === step.kind
        : !("kind" in kept) &&
          kept.plugin === step.plugin &&
          kept.action === step.action);
    let skipped = kept?.skipped;
    if (step.skipped !== undefined) {
      const why = step.skipped.why.trim();
      skipped =
        kept?.skipped && kept.skipped.why === why
          ? kept.skipped
          : { by: "coordinator" as const, why, at: now() };
    }
    const marks = {
      ...(unchanged ? preservedStepMeta(kept) : {}),
      id: step.id ?? newId("s"),
      title: step.title,
      ...(kept?.plan ? { plan: kept.plan } : {}),
      ...(skipped ? { skipped } : {}),
    };
    if (!("kind" in step))
      return {
        ...marks,
        plugin: step.plugin,
        action: step.action,
        input: step.input ?? {},
      };
    // A kept step of the same kind keeps when it was added, so a file saved since still finishes it.
    return {
      ...marks,
      kind: step.kind,
      added: unchanged && "kind" in kept ? kept.added : now(),
    };
  });

  const missing = given.flatMap((step) =>
    "plugin" in step && !session.catalog.action(step.plugin, step.action)
      ? [`${step.plugin} ${step.action}`]
      : [],
  );
  if (missing.length > 0)
    return refused(
      `No action ${missing.join(", ")}. builder discover lists them.`,
    );

  const currentViews = session
    .planSteps()
    .flatMap((step) => ("steps" in step ? step.steps : [step]));
  const viewById = new Map(currentViews.map((view) => [view.id, view]));
  const incomingIds = new Set(given.map((step) => step.id));

  for (const prev of existing) {
    if (incomingIds.has(prev.id)) continue;
    const state = viewById.get(prev.id)?.state;
    if (state !== undefined && (!canDrop(state) || state === "running")) {
      return refused(
        `Cannot drop step ${prev.id} ("${prev.title}") because it is ${state}. Keep it in steps.`,
      );
    }
  }

  const unfinished = currentViews.filter((view) => !view.finished);
  if (unfinished.length > 0 && !call.approveReplace) {
    const keepsUnfinished = unfinished.some((view) => incomingIds.has(view.id));
    if (!keepsUnfinished) {
      return {
        content:
          "Refused: cannot wipe an active unfinished plan without marking steps skipped (with { why }) or approval. Keep unfinished steps with skipped: { why } or pass approveReplace: true after the person confirms.",
        data: {
          status: "pending",
          unfinishedIds: unfinished.map((view) => view.id),
        },
        isError: true,
      };
    }
  }

  await savePlan(session, given);
  return planAnswer(session);
}

export async function questionCommand(
  session: SessionContext,
  raw: Record<string, unknown>,
): Promise<ToolResult> {
  const call = QuestionCall(raw);
  if (call instanceof type.errors) return refused(call.summary);
  const candidate = {
    questions: call.questions.map((question, index) => ({
      id: `q${String(index + 1)}`,
      question: question.question.trim(),
      header: (question.header?.trim() ?? "") || "Question",
      options: question.options ?? [],
      multiple: question.multiple === true,
      custom: question.custom !== false,
    })),
  };
  const checked = AskedQuestion(candidate);
  if (checked instanceof type.errors) return refused(checked.summary);
  const asked = await session.project.ask({ asked: checked });
  return { content: ENDED, data: { card: asked.id } };
}

function parseProxyHeaders(
  header: string | readonly string[] | undefined,
  extra: Readonly<Record<string, string>> | undefined,
): Record<string, string> | string {
  const headers: Record<string, string> = { ...extra };
  const list: readonly string[] =
    typeof header === "string" ? [header] : (header ?? []);
  for (const entry of list) {
    const colon = entry.indexOf(":");
    const key = colon > 0 ? entry.slice(0, colon).trim() : "";
    if (!key) return `Invalid --header "${entry}". Expected "Key: Value".`;
    headers[key] = entry.slice(colon + 1).trim();
  }
  return headers;
}

async function proxySecretCall(
  session: SessionContext,
  vault: Vault,
  call: typeof SecretsCall.infer,
): Promise<ToolResult> {
  const name = call.name?.trim();
  const url = call.url?.trim();
  if (!name || !url) {
    return refused(
      "Give the secret name and URL: builder secrets proxy <name> <url> [--method POST] [--header \"Key: Value\"] [--body '...'].",
    );
  }
  const headers = parseProxyHeaders(call.header, call.headers);
  if (typeof headers === "string") return refused(headers);
  const method = (call.method?.trim() ?? "GET").toUpperCase();
  const body =
    typeof call.body === "string" || call.body === undefined
      ? call.body
      : JSON.stringify(call.body);
  if (
    body !== undefined &&
    typeof call.body !== "string" &&
    !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")
  ) {
    headers["content-type"] = "application/json";
  }
  const forward = secretProxy(
    session.options.tenantId,
    session.project.id,
    name,
    vault,
  );
  const response = await forward(url, {
    method,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...(body !== undefined ? { body } : {}),
  });
  const responseText = await response.text();
  const data = {
    status: response.status,
    headers: Object.fromEntries(response.headers.entries()),
    body: responseText,
  };
  const content = responseText
    ? `HTTP ${String(response.status)}\n\n${responseText}`
    : `HTTP ${String(response.status)}`;
  return response.status >= 400
    ? { content, data, isError: true }
    : { content, data };
}

export async function secretsCommand(
  session: SessionContext,
  raw: Record<string, unknown>,
): Promise<ToolResult> {
  const call = SecretsCall(raw);
  if (call instanceof type.errors) return refused(call.summary);
  const vault = currentVault();
  if (!vault) return refused("Secrets vault is not available.");
  switch (call.operation) {
    case "proxy":
      return proxySecretCall(session, vault, call);
    case "list": {
      const secrets = listUserSecrets(vault, session.options.tenantId);
      const content =
        secrets.length === 0
          ? "No secrets configured for this workspace. The person can add them in Settings -> Secrets."
          : secrets
              .map(({ name, description, allowedHost }) => {
                const host = allowedHost ? ` [host: ${allowedHost}]` : "";
                const desc = description ? `: ${description}` : "";
                return `- ${name}${host}${desc}`;
              })
              .join("\n");
      return { content, data: { secrets } };
    }
    case "request": {
      const name = call.name?.trim();
      const reason = call.reason?.trim();
      if (!name || !reason) {
        return refused(
          'Give both --name and --reason: builder secrets request --name "<name>" --reason "<reason>".',
        );
      }
      const secret = findUserSecret(vault, session.options.tenantId, name);
      if (!secret)
        return refused(
          `No secret named "${name}". builder secrets list shows the available secrets.`,
        );
      const hostNote = secret.allowedHost
        ? ` (allowed host: ${secret.allowedHost})`
        : "";
      const asked = await session.project.ask({
        asked: {
          questions: [
            {
              id: "approve",
              header: "Secret access",
              question: `Allow this project to use secret "${secret.name}"${hostNote} through the Builder proxy?\n\nReason: ${reason}`,
              options: [
                {
                  label: SECRET_APPROVE_LABEL,
                  description: `Approve proxied access to "${secret.name}" for this project. The raw secret value stays hidden.`,
                },
                {
                  label: SECRET_DENY_LABEL,
                  description: `Deny access to "${secret.name}" for this project.`,
                },
              ],
              multiple: false,
              custom: false,
            },
          ],
        },
        resume: {
          mode: "result",
          call: {
            command: "secrets.request",
            secretId: secret.id,
            name: secret.name,
            reason,
          },
        },
      });
      return {
        content: `Requested approval to proxy secret "${secret.name}" for this project. ${ENDED}`,
        data: {
          card: asked.id,
          status: "pending_approval",
          name: secret.name,
          allowedHost: secret.allowedHost,
          reason,
        },
      };
    }
  }
}
