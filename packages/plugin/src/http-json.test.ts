import { expect, test } from "bun:test";
import { HttpJsonError, signedInHttpJson } from "./http-json.ts";
import type { HttpCredential } from "./tools.ts";

// One call through a credential the run holds, answered by fetch, and how each call was made.
function once(
  fetch: HttpCredential["fetch"],
  options: { method?: "DELETE"; signal?: AbortSignal } = {},
) {
  const seen: RequestInit[] = [];
  const answer = signedInHttpJson({
    credential: async () => ({
      kind: "http",
      fetch: async (path, init) => {
        seen.push(init ?? {});
        return fetch(path, init);
      },
    }),
    path: "/v2/machines/7",
    ...(options.method === undefined ? {} : { method: options.method }),
    maxResponseBytes: 1024,
    signal: options.signal ?? new AbortController().signal,
  });
  return { answer, seen };
}

test("a refusal carries its status and the provider's message apart from the error's message", async () => {
  const { answer } = once(async () =>
    Response.json(
      { id: "unprocessable", message: "Droplet\nlimit reached" },
      { status: 422 },
    ),
  );
  await expect(answer).rejects.toMatchObject({
    reason: "status",
    status: 422,
    words: "Droplet limit reached",
    message: "http_422",
  });
});

test("an origin that could not be reached fails the call as unreachable", async () => {
  const { answer } = once(async () => {
    throw new TypeError("Unable to connect");
  });
  await expect(answer).rejects.toBeInstanceOf(HttpJsonError);
  await expect(answer).rejects.toMatchObject({ reason: "unreachable" });
});

test("a call never follows a redirect", async () => {
  const { answer, seen } = once(
    async () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://elsewhere.example/" },
      }),
    { method: "DELETE" },
  );
  await expect(answer).rejects.toMatchObject({ status: 302 });
  expect(seen).toMatchObject([{ redirect: "manual" }]);
});

test("caller cancellation is preserved rather than reported as an outage", async () => {
  const canceled = new Error("caller canceled");
  const { answer } = once(
    async () => {
      throw canceled;
    },
    { signal: AbortSignal.abort(canceled) },
  );
  await expect(answer).rejects.toBe(canceled);
});

// A provider's API through a signed-in credential the run holds, answering each call in turn from answers
// (the last one repeated), and each ask and wait in turn; a test never really sleeps.
function provider(answers: readonly (() => Response)[]) {
  const asked: string[] = [];
  // Each ask and each wait, in the order they came.
  const events: ("ask" | "wait")[] = [];
  // Each resolve of the credential, which a renewed token reaches the call through.
  let resolves = 0;
  const call = () =>
    signedInHttpJson({
      credential: async () => {
        resolves += 1;
        return {
          kind: "http",
          fetch: async (path) => {
            asked.push(String(path));
            events.push("ask");
            return answers[Math.min(asked.length, answers.length) - 1]!();
          },
        };
      },
      path: "/v2/machines",
      body: { size: "small" },
      maxResponseBytes: 1024,
      signal: new AbortController().signal,
      sleep: async () => {
        events.push("wait");
      },
    });
  return { call, asked, events, resolves: () => resolves };
}

const refused = () => Response.json({ id: "unauthorized" }, { status: 401 });

test("a signed-in call refused while its token is renewed is asked again after the waits, and goes through once the new token arrives", async () => {
  const api = provider([refused, refused, () => Response.json({ id: 7 })]);
  expect(await api.call()).toEqual({ id: 7 });
  expect(api.events).toEqual(["ask", "wait", "ask", "wait", "ask"]);
  expect(api.resolves()).toBe(3);
});

test("a signed-in call still refused after every wait asks the person to try again or sign in again", async () => {
  const api = provider([refused]);
  await expect(api.call()).rejects.toMatchObject({
    name: "CredentialRefused",
    status: 401,
  });
  expect(api.asked).toHaveLength(4);
});

test("a credential nobody bound fails the call as unavailable without asking anyone", async () => {
  await expect(
    signedInHttpJson({
      credential: async () => undefined,
      path: "/v2/machines",
      maxResponseBytes: 1024,
      signal: new AbortController().signal,
    }),
  ).rejects.toMatchObject({ reason: "credential_unbound" });
});

test("a signed-in call that failed at the provider or lost its connection is never asked again", async () => {
  const failing = provider([() => new Response("down", { status: 503 })]);
  await expect(failing.call()).rejects.toMatchObject({ status: 503 });
  expect(failing.asked).toHaveLength(1);
  const reset = provider([
    () => {
      throw new TypeError("socket closed");
    },
  ]);
  await expect(reset.call()).rejects.toMatchObject({ reason: "unreachable" });
  expect(reset.asked).toHaveLength(1);
});
