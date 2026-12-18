import { expect, test } from "bun:test";
import { DiagnosticLog } from "./diagnostic-log.ts";

const clock = () => {
  let tick = 0;
  return () => `2026-12-17T10:00:${String(tick++).padStart(2, "0")}.000Z`;
};

test("keeps only the newest errors and failed requests", () => {
  const log = new DiagnosticLog(2, clock());
  for (const n of [1, 2, 3]) {
    log.error("console", `failure ${String(n)}`);
    log.failedRequest({ method: "GET", url: `/api/${String(n)}`, status: 500 });
  }
  const { errors, failedRequests } = log.snapshot();
  expect(errors.map((error) => error.message)).toEqual([
    "failure 2",
    "failure 3",
  ]);
  expect(failedRequests.map((request) => request.path)).toEqual([
    "/api/2",
    "/api/3",
  ]);
});

test("keeps a failed request's path without its query", () => {
  const log = new DiagnosticLog(20, clock());
  log.failedRequest({
    method: "POST",
    url: "http://localhost:5173/api/tenants/t1/projects?token=abc123",
    status: 409,
    code: "project_archived",
  });
  expect(log.snapshot().failedRequests).toEqual([
    {
      at: "2026-12-17T10:00:00.000Z",
      method: "POST",
      path: "/api/tenants/t1/projects",
      status: 409,
      code: "project_archived",
    },
  ]);
});

test("counts a project stream's reconnects and its furthest event", () => {
  const log = new DiagnosticLog(20, clock());
  log.stream("p1", "opened");
  log.stream("p1", 40);
  log.stream("p1", "dropped");
  log.stream("p1", "opened");
  log.stream("p1", 38);
  log.stream("p1", "dropped");
  expect(log.snapshot().streams).toEqual([
    {
      projectId: "p1",
      connected: false,
      lastEventId: 40,
      reconnects: 2,
      since: "2026-12-17T10:00:04.000Z",
    },
  ]);
});

test("hears uncaught errors, unhandled rejections and logged errors", () => {
  const log = new DiagnosticLog(20, clock());
  const page = new EventTarget();
  const logged: unknown[][] = [];
  const terminal = { error: (...args: unknown[]) => logged.push(args) };
  log.install(page, terminal);

  page.dispatchEvent(
    new ErrorEvent("error", { error: new TypeError("steps is undefined") }),
  );
  page.dispatchEvent(
    Object.assign(new Event("unhandledrejection"), {
      reason: new Error("stream closed"),
    }),
  );
  terminal.error("Render failed:", new RangeError("no such step"));

  expect(
    log.snapshot().errors.map(({ kind, message }) => ({ kind, message })),
  ).toEqual([
    { kind: "uncaught", message: "TypeError: steps is undefined" },
    { kind: "rejection", message: "Error: stream closed" },
    { kind: "console", message: "Render failed: RangeError: no such step" },
  ]);
  expect(logged).toEqual([["Render failed:", new RangeError("no such step")]]);
});

test("keeps errors and words but not other logged values, which can hold secrets", () => {
  const log = new DiagnosticLog(20, clock());
  const page = new EventTarget();
  const terminal: { error: (...args: unknown[]) => void } = {
    error: () => undefined,
  };
  log.install(page, terminal);

  terminal.error("Saving failed:", { headers: { authorization: "sk-live-1" } });
  page.dispatchEvent(
    Object.assign(new Event("unhandledrejection"), {
      reason: { token: "sk-live-2" },
    }),
  );

  const messages = log.snapshot().errors.map((error) => error.message);
  expect(messages).toHaveLength(2);
  expect(messages[0]).toStartWith("Saving failed: ");
  for (const message of messages) expect(message).not.toContain("sk-live");
});
