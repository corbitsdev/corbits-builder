import { expect, test } from "bun:test";
import { Hono } from "hono";
import { createDeltaBus } from "./delta-bus.ts";
import { createDeltaRelay } from "./delta-relay.ts";

function relay(holder: string | undefined) {
  const deltas = createDeltaBus();
  const app = new Hono();
  app.post(
    "/internal/deltas/:runId",
    createDeltaRelay({
      deltas,
      node: {
        workerOf: (token) => (token === "good" ? "w1" : undefined),
        leaseHolder: async () => holder,
      },
    }),
  );
  const post = (token: string, body: unknown, runId = "r1") =>
    app.request(`/internal/deltas/${runId}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  return { deltas, post };
}

const body = {
  frames: [
    {
      runId: "r1",
      intentId: "i1",
      attempt: 0,
      ordinal: 0,
      deltas: [{ type: "text", text: "hi" }],
    },
    {
      runId: "other",
      intentId: "i1",
      attempt: 0,
      ordinal: 0,
      deltas: [{ type: "text", text: "no" }],
    },
  ],
};

test("the lease holder's frames for the run reach the bus", async () => {
  const { deltas, post } = relay("w1");
  expect((await post("good", body)).status).toBe(204);
  expect(deltas.current("r1").map((partial) => partial.text)).toEqual(["hi"]);
  expect(deltas.current("other")).toEqual([]);
});

test("an unknown token is refused", async () => {
  const { deltas, post } = relay("w1");
  expect((await post("bad", body)).status).toBe(401);
  expect(deltas.current("r1")).toEqual([]);
});

test("a worker that does not hold the lease is refused", async () => {
  const { deltas, post } = relay("w2");
  expect((await post("good", body)).status).toBe(403);
  expect(deltas.current("r1")).toEqual([]);
});

test("a malformed batch is refused", async () => {
  const { post } = relay("w1");
  expect((await post("good", { frames: [{ runId: "r1" }] })).status).toBe(400);
});
