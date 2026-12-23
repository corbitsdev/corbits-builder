import { NotificationPreferences } from "@corbits-builder/schemas/notifications";
import {
  DEFAULT_QUESTIONS,
  QuestionsPreference,
} from "@corbits-builder/schemas/settings";
import { queryOptions } from "@tanstack/react-query";
import { type } from "arktype";
import { workspaceTenantId } from "../api/auth.ts";
import {
  ProductApiError,
  serverCredentials,
  serverOrigin,
} from "../api/transport.ts";
import { keys } from "./keys.ts";

export type BuilderPersonality = "warm" | "direct" | "playful" | "formal";

export type BuilderVerbosity = "terse" | "balanced" | "detailed";

export type BuilderTechnicalSpeak = "plain" | "mixed" | "technical";

export type BuilderPreferencesValue = {
  personality: BuilderPersonality;
  verbosity: BuilderVerbosity;
  technicalSpeak: BuilderTechnicalSpeak;
  questions: QuestionsPreference;
  askBeforeDesign: boolean;
  askBeforeBuild: boolean;
  /** Not saved until the person changes one, so an older Builder still reads what was saved. */
  notifications?: NotificationPreferences;
};

const DEFAULT_PREFERENCES: BuilderPreferencesValue = {
  personality: "warm",
  verbosity: "balanced",
  technicalSpeak: "plain",
  questions: DEFAULT_QUESTIONS,
  askBeforeDesign: true,
  askBeforeBuild: true,
};

const BuilderPreferencesSchema = type({
  "personality?": "'warm' | 'direct' | 'playful' | 'formal'",
  "verbosity?": "'terse' | 'balanced' | 'detailed'",
  "technicalSpeak?": "'plain' | 'mixed' | 'technical'",
  "questions?": QuestionsPreference,
  "askBeforeDesign?": "boolean",
  "askBeforeBuild?": "boolean",
  "notifications?": NotificationPreferences,
});

const PreferencesFieldSchema = type({
  value: BuilderPreferencesSchema.or("null"),
  version: "number.integer >= 0",
});

const PersonalSettingsResponse = type({
  fields: {
    "preferences?": PreferencesFieldSchema,
  },
});

const SavePreferencesReceipt = type({
  record: PersonalSettingsResponse,
  "conflicts?": type({ field: "string" }).array(),
});

/** The preferences with their version, which a save names so that it never overwrites a newer one. */
export type PreferencesField = {
  value: BuilderPreferencesValue;
  version: number;
};

type SaveVariables = {
  next: BuilderPreferencesValue;
  baseVersion: number;
};

function personalSettingsUrl(tenantId: string): string {
  return `${serverOrigin()}/api/tenants/${encodeURIComponent(tenantId)}/settings/me`;
}

function normalizeField(
  field: typeof PreferencesFieldSchema.infer | undefined,
): PreferencesField {
  if (field === undefined) {
    return { value: DEFAULT_PREFERENCES, version: 0 };
  }
  if (field.value === null) {
    return { value: DEFAULT_PREFERENCES, version: field.version };
  }
  return {
    value: {
      ...DEFAULT_PREFERENCES,
      ...field.value,
    },
    version: field.version,
  };
}

async function fetchPreferencesField(): Promise<PreferencesField> {
  const tenantId = await workspaceTenantId();
  const response = await fetch(personalSettingsUrl(tenantId), {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    credentials: serverCredentials(),
  });
  if (!response.ok) throw new ProductApiError(response);
  const parsed = PersonalSettingsResponse(await response.json());
  if (parsed instanceof type.errors) {
    throw new Error("Your preferences could not be read.");
  }
  return normalizeField(parsed.fields.preferences);
}

export async function savePreferencesField({
  next,
  baseVersion,
}: SaveVariables): Promise<{ saved: PreferencesField; conflict: boolean }> {
  const tenantId = await workspaceTenantId();
  const response = await fetch(`${personalSettingsUrl(tenantId)}/save`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    cache: "no-store",
    credentials: serverCredentials(),
    body: JSON.stringify({
      command: "save_settings",
      idempotencyKey: crypto.randomUUID(),
      fields: {
        preferences: {
          value: next,
          baseVersion,
        },
      },
    }),
  });
  if (!response.ok) throw new ProductApiError(response);
  const parsed = SavePreferencesReceipt(await response.json());
  if (parsed instanceof type.errors) {
    throw new Error("Your preferences could not be saved.");
  }
  const conflict =
    parsed.conflicts?.some((item) => item.field === "preferences") === true;
  return {
    saved: normalizeField(parsed.record.fields.preferences),
    conflict,
  };
}

/** The person's preferences as saved in the open workspace. */
export const preferencesQuery = queryOptions({
  queryKey: keys.preferences,
  meta: { persist: false },
  queryFn: fetchPreferencesField,
});
