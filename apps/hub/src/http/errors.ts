import { type, type ArkError, type ArkErrors } from "arktype";

// Agents see a rejection's reasons only in this list form.
export type RequestErrorIssue = { path: string; message: string };
type Issues = readonly RequestErrorIssue[];

/**
 * A request the hub refuses, with the status and code it answers. Any layer may throw it; the
 * routes' error handler turns it into `{ code, ...details }`.
 */
export class RequestError extends Error {
  readonly details: Record<string, unknown>;
  readonly issues?: readonly RequestErrorIssue[];
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 502 | 503,
    readonly code: string,
    rawDetails:
      | { issues?: Issues | ArkErrors | string; [detail: string]: unknown }
      | readonly RequestErrorIssue[] = {},
    options?: ErrorOptions,
  ) {
    super(code, options);
    if (Array.isArray(rawDetails)) {
      this.issues = rawDetails;
      this.details = { issues: rawDetails };
      return;
    }
    const { issues, ...details } = rawDetails as {
      issues?: Issues | ArkErrors | string;
      [detail: string]: unknown;
    };
    const listed = issues instanceof type.errors ? typeIssues(issues) : issues;
    if (Array.isArray(listed)) {
      this.issues = listed;
    }
    this.details =
      listed === undefined ? details : { ...details, issues: listed };
  }
}

function issuePath(issue: ArkError, root: string | undefined): string {
  if (root === undefined) return issue.propString;
  if (!issue.propString || issue.propString.startsWith("["))
    return root + issue.propString;
  return root + "." + issue.propString;
}

// arktype's problem text and union expected text quote the submitted value; reasons name the rule only.
function issueMessage(issue: ArkError): string {
  if (issue.code === "union") return "is not one of the allowed values";
  if (issue.expected === "removed") return "is not allowed here";
  return ("must be " + issue.expected).slice(0, 200);
}

export const typeIssues = (errors: ArkErrors, root?: string): Issues =>
  [...errors]
    .flatMap((issue) => issue.flat)
    .slice(0, 10)
    .map((issue) => ({
      path: issuePath(issue, root),
      message: issueMessage(issue),
    }));
