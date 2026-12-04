import { expect, test } from "bun:test";
import type { PluginSignInState } from "@corbits-builder/schemas/settings";
import { followSignIn } from "./sign-in.ts";

const reads = (states: PluginSignInState[]) => async () =>
  states.shift() ?? { status: "pending" };

test("a followed sign-in ends with the first status that is no longer pending", async () => {
  const end = await followSignIn(
    reads([{ status: "pending" }, { status: "pending" }, { status: "done" }]),
    {
      deadline: Number.POSITIVE_INFINITY,
      signal: new AbortController().signal,
      sleep: async () => {},
    },
  );
  expect(end).toEqual({ status: "done" });
});

test("a sign-in still pending at the deadline ends late", async () => {
  let now = 0;
  const end = await followSignIn(reads([]), {
    deadline: 3_000,
    signal: new AbortController().signal,
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    },
  });
  expect(end).toEqual({ status: "late" });
});

test("aborting stops following", async () => {
  const controller = new AbortController();
  const following = followSignIn(reads([]), {
    deadline: Number.POSITIVE_INFINITY,
    signal: controller.signal,
    sleep: async () => controller.abort(),
  });
  await expect(following).rejects.toThrow();
});
