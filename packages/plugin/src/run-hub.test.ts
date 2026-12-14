import { expect, test } from "bun:test";
import { waitingWithin, type Clock } from "./run-hub.ts";

// A clock whose sleeps move its time on at once, recording each.
function fakeClock() {
  let now = 0;
  const slept: number[] = [];
  const clock: Clock = {
    now: () => now,
    sleep: async (ms) => {
      slept.push(ms);
      now += ms;
    },
  };
  return { clock, slept };
}

test("a wait asks again every so often until its window is over", async () => {
  const { clock, slept } = fakeClock();
  const more = waitingWithin(clock, new AbortController().signal, {
    withinMs: 9_000,
    everyMs: 3_000,
  });
  const answers: boolean[] = [];
  for (let ask = 0; ask < 5; ask++) answers.push(await more());
  expect(answers).toEqual([true, true, true, false, false]);
  expect(slept).toEqual([3_000, 3_000, 3_000]);
});

test("a wait counts its window from when it says, not from when it is made", async () => {
  const { clock } = fakeClock();
  await clock.sleep(5_000);
  const more = waitingWithin(clock, new AbortController().signal, {
    withinMs: 5_000,
    everyMs: 1_000,
    from: 0,
  });
  expect(await more()).toBe(false);
});

test("a cancelled run ends the wait at once, throwing what cancelled it", async () => {
  const controller = new AbortController();
  const cancelled = new Error("stopped");
  const more = waitingWithin(
    {
      now: () => 0,
      sleep: () => new Promise(() => undefined),
    },
    controller.signal,
    { withinMs: 60_000, everyMs: 30_000 },
  );
  const asked = more();
  controller.abort(cancelled);
  await expect(asked).rejects.toBe(cancelled);
});
