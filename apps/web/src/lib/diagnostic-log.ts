/** An error the interface hit: one it logged, one nothing caught, or a promise nothing awaited. */
export type ClientError = {
  at: string;
  kind: "console" | "uncaught" | "rejection";
  message: string;
};

/** A request the server refused or that never reached it (status 0), with the refusal's code. */
export type FailedRequest = {
  at: string;
  method: string;
  path: string;
  status: number;
  code?: string;
};

/** A project's live event stream as the interface holds it. */
export type StreamState = {
  projectId: string;
  connected: boolean;
  lastEventId: number;
  reconnects: number;
  since: string;
};

export type DiagnosticLogSnapshot = {
  errors: ClientError[];
  failedRequests: FailedRequest[];
  streams: StreamState[];
};

const KEPT = 20;
const MESSAGE_CHARS = 500;

const WITHHELD = "[value withheld]";

// Only an error's name and message, and words, go into the copied details: any other value logged
// beside them, such as a request's body or a store's state, is left out rather than serialised.
function describe(cause: unknown): string {
  if (cause instanceof Error) return `${cause.name}: ${cause.message}`;
  if (typeof cause === "string") return cause;
  return WITHHELD;
}

type ErrorTarget = Pick<EventTarget, "addEventListener">;
type ErrorConsole = { error: (...args: unknown[]) => void };

/**
 * What the interface saw go wrong, newest last and only the last few of each, so a report can say
 * it without a developer opening the browser's console. Lives in memory: a reload starts it over.
 */
export class DiagnosticLog {
  private readonly errors: ClientError[] = [];
  private readonly requests: FailedRequest[] = [];
  private readonly streams = new Map<string, StreamState>();

  constructor(
    private readonly capacity = KEPT,
    private readonly now = () => new Date().toISOString(),
  ) {}

  private keep<T>(list: T[], entry: T) {
    list.push(entry);
    if (list.length > this.capacity)
      list.splice(0, list.length - this.capacity);
  }

  error(kind: ClientError["kind"], ...causes: unknown[]): void {
    this.keep(this.errors, {
      at: this.now(),
      kind,
      message: causes.map(describe).join(" ").slice(0, MESSAGE_CHARS),
    });
  }

  /** Keeps a failed request by its path alone: a query can carry a token. */
  failedRequest(entry: Omit<FailedRequest, "at" | "path"> & { url: string }) {
    const { url, ...rest } = entry;
    this.keep(this.requests, {
      at: this.now(),
      path: new URL(url, "http://localhost").pathname,
      ...rest,
    });
  }

  /**
   * A project's stream opened, dropped (the interface opens it again after a wait) or closed, or
   * passed an event, by its id.
   */
  stream(projectId: string, change: "opened" | "dropped" | "closed" | number) {
    const state = this.streams.get(projectId) ?? {
      projectId,
      connected: false,
      lastEventId: 0,
      reconnects: 0,
      since: this.now(),
    };
    this.streams.set(projectId, state);
    if (typeof change === "number")
      state.lastEventId = Math.max(state.lastEventId, change);
    else
      Object.assign(state, {
        connected: change === "opened",
        reconnects: state.reconnects + (change === "dropped" ? 1 : 0),
        since: this.now(),
      });
  }

  snapshot(): DiagnosticLogSnapshot {
    return {
      errors: this.errors.map((error) => ({ ...error })),
      failedRequests: this.requests.map((request) => ({ ...request })),
      streams: [...this.streams.values()].map((stream) => ({ ...stream })),
    };
  }

  /** Hears the page's uncaught errors and unhandled rejections, and what it logs as an error. */
  install(target: ErrorTarget, log: ErrorConsole): void {
    target.addEventListener("error", (event) => {
      this.error(
        "uncaught",
        event instanceof ErrorEvent ? (event.error ?? event.message) : event,
      );
    });
    target.addEventListener("unhandledrejection", (event) => {
      this.error(
        "rejection",
        "reason" in event ? (event as PromiseRejectionEvent).reason : event,
      );
    });
    const original = log.error.bind(log);
    log.error = (...args: unknown[]) => {
      this.error("console", ...args);
      original(...args);
    };
  }
}

/** The page's own log, installed once at start and read by the feedback form. */
export const diagnosticLog = new DiagnosticLog();
