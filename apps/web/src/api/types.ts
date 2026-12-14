import type { ProjectStage } from "@corbits-builder/schemas/project";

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
