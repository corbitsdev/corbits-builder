import { expect, test } from "bun:test";
import { ServerErrors } from "./server-errors.ts";

const failure = (index: number, path?: string) => ({
  at: `2026-12-17T10:00:${String(index).padStart(2, "0")}.000Z`,
  message: `failure ${String(index)}`,
  status: 500,
  ...(path === undefined ? {} : { path }),
});

test("keeps only the newest failures, oldest first", () => {
  const errors = new ServerErrors(3);
  for (let index = 1; index <= 5; index++) errors.record(failure(index));
  expect(errors.for("ws-a", true).map((error) => error.message)).toEqual([
    "failure 3",
    "failure 4",
    "failure 5",
  ]);
});

test("a workspace on a shared server reads only its own requests' failures", () => {
  const errors = new ServerErrors();
  errors.record(failure(1, "/api/tenants/ws-a/projects/sb-1/diagnostics"));
  errors.record(failure(2, "/api/tenants/ws-b/projects/sb-2/mutations"));
  errors.record(failure(3, "/api/auth/get-session"));
  errors.record(failure(4));

  expect(errors.for("ws-a", false)).toEqual([
    failure(1, "/api/tenants/ws-a/projects/sb-1/diagnostics"),
  ]);
  expect(errors.for("ws-a", true).map((error) => error.message)).toEqual([
    "failure 1",
    "failure 2",
    "failure 3",
    "failure 4",
  ]);
});

test("a long failure, such as a stack, is cut to a readable length", () => {
  const errors = new ServerErrors();
  errors.record({
    at: "2026-12-17T10:00:00.000Z",
    message: "x".repeat(10_000),
  });
  const kept = errors.for("ws-a", true)[0]?.message ?? "";
  expect(kept.length).toBeGreaterThan(0);
  expect(kept.length).toBeLessThan(5_000);
});
