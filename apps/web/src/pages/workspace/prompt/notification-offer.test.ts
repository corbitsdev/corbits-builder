import { expect, test } from "bun:test";
import { DEFAULT_NOTIFICATIONS } from "@corbits-builder/schemas/notifications";
import type { BrowserNotifies } from "../../../lib/browser-notifications.ts";
import {
  acceptInBrowser,
  browserChoice,
  wasIgnored,
} from "./notification-offer.model.ts";

async function accept(answer: BrowserNotifies): Promise<string[]> {
  const did: string[] = [];
  await acceptInBrowser({
    ask: async () => answer,
    save: () => did.push("save"),
    putAway: () => did.push("put away"),
  });
  return did;
}

test("a browser at never gets what the app starts with; a choice made before is kept", () => {
  expect(browserChoice(DEFAULT_NOTIFICATIONS)).toBe("finished");
  expect(browserChoice({ ...DEFAULT_NOTIFICATIONS, browser: "needed" })).toBe(
    "needed",
  );
});

test("the offer stays and nothing is saved when the browser's question is closed", async () => {
  expect(await accept("unasked")).toEqual([]);
});

test("a real answer puts the offer away, and only a yes is saved", async () => {
  expect(await accept("allowed")).toEqual(["put away", "save"]);
  expect(await accept("blocked")).toEqual(["put away"]);
});

test("an offer still in view when the turn ends was ignored", () => {
  expect(wasIgnored({ working: true, offered: true }, false)).toBe(true);
  expect(wasIgnored({ working: true, offered: true }, true)).toBe(false);
  expect(wasIgnored({ working: true, offered: false }, false)).toBe(false);
});
