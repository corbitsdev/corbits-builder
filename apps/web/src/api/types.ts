import { type } from "arktype";
import type { ArtifactListItem } from "@corbits-builder/schemas/artifact";
import type {
  ProjectExport,
  ProjectStage,
} from "@corbits-builder/schemas/project";
import type { HttpCredentialDeclaration } from "@corbits-builder/plugin";

const NestedRefusal = type({
  error: { code: "string", "message?": "string" },
});
const FlatRefusal = type({
  "code?": "string",
  "message?": "string",
  "text?": "string",
});
export const ServerRefusal = NestedRefusal.or(FlatRefusal);

export type RefusalDetail = {
  code?: string;
  message?: string;
  text?: string;
};

/** Parses a server refusal payload in either nested `{ error: { code, message } }` or flat `{ code, message, text }` form. */
export function parseRefusal(body: unknown): RefusalDetail {
  const parsed = ServerRefusal(body);
  if (parsed instanceof type.errors) return {};
  if ("error" in parsed) {
    return {
      code: parsed.error.code,
      ...(parsed.error.message ? { message: parsed.error.message } : {}),
    };
  }
  return {
    ...(parsed.code !== undefined ? { code: parsed.code } : {}),
    ...(parsed.message && parsed.message.length > 0
      ? { message: parsed.message }
      : {}),
    ...(parsed.text !== undefined ? { text: parsed.text } : {}),
  };
}

export type ApiErrorDetail = {
  code: string;
  message: string;
  correlationId: string;
  retryable: boolean;
};

/** A failed call the interface can name: a refusal or a server it could not reach. */
export class ApiFailure extends Error {
  readonly detail: ApiErrorDetail;
  readonly httpStatus: number | undefined;
  constructor(
    detail: ApiErrorDetail,
    httpStatus?: number,
    options?: ErrorOptions,
  ) {
    super(detail.message, options);
    this.name = "ApiFailure";
    this.detail = detail;
    this.httpStatus = httpStatus;
  }
}

/** The coordinator's open input park: the person's move in the conversation. */
export type Wait = {
  runId: string;
  park: { seq: number };
};

/** A project-list summary. `stage` is the server's, from native state. */
export type ProjectSummary = {
  id: string;
  title: string;
  stage: ProjectStage;
  shippedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  lastActivityAt: string;
};

/** One row of the artifact list route: the current version of a project document. */
export type ProjectArtifact = ArtifactListItem;

/** A root tenant the person belongs to under the install root. */
export type Workspace = Readonly<{
  id: string;
  name: string;
}>;

/** Where an API key is sent, and how, as its plugin declares it. */
export type ApiKeySending = Pick<HttpCredentialDeclaration, "origin" | "sends">;

export type PackageZipReviewerQuery = {
  name?: string;
  persona?: string;
};

export type ProjectImportOptions = { file: ProjectExport; profile?: string };

/** A chat turn as the conversation renders it. */
export type ChatMessage = {
  readonly id: string;
  readonly author: "me" | "agent";
  readonly body: string;
  readonly at: string;
  /** A person turn: the message id the server minted on its 202 acceptance. */
  readonly triggerMessageId?: string;
};

/** One committed conversation event, verbatim from the server's contract. */
export type ConversationEvent = {
  seq: number;
  type: string;
  body: Record<string, unknown>;
};
