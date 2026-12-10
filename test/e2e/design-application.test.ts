import { expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  expect as browserExpect,
  type Locator,
  type Page,
} from "@playwright/test";
import { type } from "arktype";
import { ThemeTokenFile } from "@corbits-builder/schemas/theme-tokens";
import {
  execute,
  ok,
  openProject,
  results,
  say,
  turn,
  user,
} from "./support/scripted-project.ts";
import { openWebApp } from "./support/web-app.ts";

const CustomTokens = type({ custom: ThemeTokenFile });
const READY = "Tell me when to show the designs.";
const TAKEN = "Quiet it is.";

const quiet: unknown = await Bun.file(
  resolve(import.meta.dir, "../../plugins/designer/tokens/quiet.tokens.json"),
).json();

const designApplication = (id: string) =>
  execute(id, "designer", "design-application", {});

async function inTheRoom(walk: (page: Page, send: Locator) => Promise<void>) {
  const project = await openProject({
    start: { idea: "A dog-walking app for walkers.", title: "Walks" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("dog-walking"), say(READY)),
          turn(user("Show the designs"), designApplication("c_open")),
          turn(results(ok("c_open", "execute")), say(TAKEN)),
        ],
      },
    },
  });
  const web = await openWebApp(async (request) => {
    const { baseUrl, cookie } = project.hub;
    const url = new URL(request.url);
    const headers = new Headers(request.headers);
    headers.set("cookie", cookie);
    headers.set("origin", baseUrl);
    headers.delete("host");
    const init: RequestInit = { method: request.method, headers };
    if (request.method !== "GET" && request.method !== "HEAD")
      init.body = await request.arrayBuffer();
    return fetch(new URL(url.pathname + url.search, baseUrl), init);
  });
  try {
    await project.heard(READY);
    await project.say("Show the designs.");
    await project.question();

    const page = await web.browser.newPage();
    await page.addInitScript(() =>
      sessionStorage.setItem("sb.model-setup.later", "1"),
    );
    await page.goto(web.url.href);
    await page.getByText("Walks").first().click();
    await walk(page, page.locator('[data-slot="prompt-input-submit"]'));
    await project.heard(TAKEN);
    return await project.values(["design.theme", "design.tokens"]);
  } finally {
    await web.close();
    await project.close();
  }
}

test("in the room, the box asks about inspiration, shows a picked design as a chip that clears it, and sends the pick", async () => {
  const saved = await inTheRoom(async (page, send) => {
    const ways = page.locator('[data-slot="screen-ask"]').getByRole("radio");
    const chip = page.locator('[data-slot="box-token"]');
    const card = page.getByRole("radio", { name: "Quiet" });
    await browserExpect(ways).toHaveCount(3);
    await browserExpect(send).toBeDisabled();

    await card.click();
    await browserExpect(ways.first()).toBeChecked();
    await browserExpect(chip).toContainText("Quiet");
    await browserExpect(send).toBeEnabled();

    await chip.getByRole("button").click();
    await browserExpect(chip).toHaveCount(0);
    await browserExpect(card).not.toBeChecked();
    await browserExpect(ways.first()).toBeChecked();
    await browserExpect(send).toBeDisabled();
    // The host keeps a draft only while it fits the answer schema. After a reload the cleared pick
    // must come back, and another way must hold.
    await page.reload();
    await browserExpect(ways.first()).toBeChecked();
    await browserExpect(chip).toHaveCount(0);
    await ways.last().click();
    await browserExpect(ways.last()).toBeChecked();
    await browserExpect(send).toBeDisabled();

    await card.click();
    await browserExpect(ways.first()).toBeChecked();
    await browserExpect(chip).toContainText("Quiet");
    await send.click();
  });
  expect(saved).toEqual({
    "design.theme": "quiet",
    "design.tokens": { quiet: quiet },
  });
}, 600_000);

async function walkToCustomSet(
  walk: (page: Page, send: Locator) => Promise<void>,
): Promise<ThemeTokenFile> {
  const saved = await inTheRoom(walk);
  expect(saved["design.theme"]).toBe("custom");
  return CustomTokens.assert(saved["design.tokens"]).custom;
}

// A color or typography step opens on its first card, so an untouched Send continues with it.
async function sendFirstOn(page: Page, step: string, send: Locator) {
  const cards = page.locator(`[data-step="${step}"]`).getByRole("radio");
  await browserExpect(cards.first()).toBeChecked();
  await send.click();
}

test("in the room, the guided path walks the sliders, scorecard, color and typography to a saved custom set", async () => {
  const custom = await walkToCustomSet(async (page, send) => {
    const ways = page.locator('[data-slot="screen-ask"]').getByRole("radio");
    await browserExpect(ways).toHaveCount(3);
    await ways.nth(1).click();
    await browserExpect(ways.nth(1)).toBeChecked();
    await send.click();

    const slidersStep = page.locator('[data-step="sliders"]');
    await browserExpect(slidersStep).toBeVisible();
    const sliders = slidersStep.getByRole("slider");
    await browserExpect(sliders).toHaveCount(4);
    for (let at = 0; at < 4; at += 1) {
      await sliders.nth(at).fill("4");
      await browserExpect(sliders.nth(at)).toHaveValue("4");
    }
    await send.click();

    await browserExpect(page.locator('[data-step="scorecard"]')).toBeVisible();
    await send.click();
    await sendFirstOn(page, "color", send);
    await sendFirstOn(page, "typography", send);
  });

  // Stop 4 on every slider produces sharp 6px corners, solid status tints, 0% accent, still motion, and 5px base spacing.
  expect(custom).toMatchObject({
    radius: {
      $type: "dimension",
      md: { $value: { value: 6, unit: "px" } },
      sm: { $value: { value: 2, unit: "px" } },
      control: { $value: { value: 6, unit: "px" } },
    },
    color: {
      light: {
        success: { $value: { alpha: 1 } },
        "success-foreground": { $value: { alpha: 1 } },
        warning: { $value: { alpha: 1 } },
        "warning-foreground": { $value: { alpha: 1 } },
        accent: { $value: { alpha: 0 } },
      },
    },
    motion: {
      duration: {
        $type: "duration",
        micro: { $value: { value: 0, unit: "ms" } },
        standard: { $value: { value: 0, unit: "ms" } },
        large: { $value: { value: 0, unit: "ms" } },
      },
    },
    space: {
      $type: "dimension",
      "3": { $value: { value: 5, unit: "px" } },
    },
  });
}, 600_000);

test("in the room, the inspiration path keeps the person's ideas from color through typography to a saved custom set", async () => {
  await walkToCustomSet(async (page, send) => {
    const ways = page.locator('[data-slot="screen-ask"]').getByRole("radio");
    const ideas = "Warm paper and ink, like a corner bakery.";
    const chip = page.locator('[data-slot="box-token"]');
    await browserExpect(ways).toHaveCount(3);
    await ways.last().click();
    await browserExpect(ways.last()).toBeChecked();
    await page.locator('[data-slot="prompt-input-field"] textarea').fill(ideas);
    await send.click();
    await browserExpect(chip).toContainText(ideas);
    await sendFirstOn(page, "color", send);
    await browserExpect(chip).toContainText(ideas);
    await sendFirstOn(page, "typography", send);
  });
}, 600_000);
