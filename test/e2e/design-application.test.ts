import { expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  expect as browserExpect,
  type Locator,
  type Page,
} from "@playwright/test";
import { type } from "arktype";
import { createArtifact } from "@corbits/artifacts";
import { ThemeTokenFile } from "@corbits-builder/schemas/theme-tokens";
import {
  execute,
  ok,
  openProject,
  projectPerson,
  results,
  say,
  turn,
  user,
  type ScriptedProject,
} from "./support/scripted-project.ts";
import { openHubWebApp } from "./support/web-app.ts";

const CustomTokens = type({ custom: ThemeTokenFile });
const READY = "Tell me when to show the designs.";
const TAKEN = "Quiet it is.";

const quiet: unknown = await Bun.file(
  resolve(import.meta.dir, "../../plugins/designer/tokens/quiet.tokens.json"),
).json();

const designApplication = (id: string, input: Record<string, unknown> = {}) =>
  execute(id, "designer", "design-application", input);

// Valid 1x1 coral PNG, stored as a material data URL just as POST /:projectId/materials stores it.
const SAMPLE_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function inTheRoom(
  walk: (page: Page, send: Locator) => Promise<void>,
  options?: {
    input?: Record<string, unknown>;
    beforeOpen?: (project: ScriptedProject) => Promise<void>;
    keys?: readonly string[];
  },
) {
  const project = await openProject({
    start: { idea: "A dog-walking app for walkers.", title: "Walks" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("dog-walking"), say(READY)),
          turn(
            user("Show the designs"),
            designApplication("c_open", options?.input),
          ),
          turn(results(ok("c_open", "execute")), say(TAKEN)),
        ],
      },
    },
  });
  const web = await openHubWebApp(project.hub);
  try {
    await project.heard(READY);
    if (options?.beforeOpen !== undefined) await options.beforeOpen(project);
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
    return await project.values(
      options?.keys ?? ["design.theme", "design.tokens"],
    );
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

// A color or typography step opens on a pre-selected option, so an untouched Send continues with it.
async function sendFirstOn(page: Page, step: string, send: Locator) {
  const checked = page
    .locator(`[data-step="${step}"]`)
    .getByRole("radio", { checked: true });
  await browserExpect(checked).toHaveCount(1);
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

  // Stop 4 on every slider produces sharp 0px corners, solid status tints, 0% accent, still motion, and 5px base spacing.
  expect(custom).toMatchObject({
    radius: {
      $type: "dimension",
      md: { $value: { value: 0, unit: "px" } },
      sm: { $value: { value: 0, unit: "px" } },
      lg: { $value: { value: 0, unit: "px" } },
      control: { $value: { value: 0, unit: "px" } },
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

test("in the room, coordinator inspiration cards render uploaded PNG thumbnails, quotes, and objections on the scorecard and persist to lookAnswers", async () => {
  const inspiration = [
    {
      id: "shared-moodboard",
      source: "inspiration",
      title: "Warm paper tones from moodboard",
      from: "moodboard.png",
      materialNames: ["moodboard.png"],
    },
    {
      id: "said-handmade",
      source: "said",
      title: "Hand-drawn touches",
      quote: "It should feel handmade.",
    },
    {
      id: "objected-neon",
      source: "objected",
      title: "No loud gradients",
      quote: "Neon gradients",
    },
  ];
  const saved = await inTheRoom(
    async (page, send) => {
      const ways = page.locator('[data-slot="screen-ask"]').getByRole("radio");
      await browserExpect(ways).toHaveCount(3);
      await ways.nth(1).click();
      await browserExpect(ways.nth(1)).toBeChecked();
      await send.click();

      await browserExpect(page.locator('[data-step="sliders"]')).toBeVisible();
      await send.click();

      const scorecard = page.locator('[data-step="scorecard"]');
      await browserExpect(scorecard).toBeVisible();
      await browserExpect(scorecard).toContainText(
        "Warm paper tones from moodboard",
      );
      await browserExpect(scorecard).toContainText("It should feel handmade.");
      await browserExpect(scorecard).toContainText("Neon gradients");
      const thumb = scorecard.locator('img[src^="data:image/png;base64,"]');
      await browserExpect(thumb).toHaveCount(1);
      await browserExpect(thumb).toHaveAttribute("src", SAMPLE_PNG_DATA_URL);

      await send.click();
      await sendFirstOn(page, "color", send);
      await sendFirstOn(page, "typography", send);
    },
    {
      input: { inspiration },
      keys: ["design.theme", "design.sliders", "design.overrides"],
      beforeOpen: async (project) => {
        const person = {
          tenantId: project.tenantId,
          principalId: await projectPerson(project),
        };
        await project.hub.db.transaction((tx) =>
          createArtifact(tx, {
            scope: person,
            ownerPrincipalId: person.principalId,
            kind: "material",
            title: "moodboard.png",
            content: SAMPLE_PNG_DATA_URL,
            source: { origin: "manual" },
          }),
        );
      },
    },
  );

  expect(saved["design.theme"]).toBe("custom");
  expect(saved["design.overrides"]).toMatchObject({
    inspiration: [
      {
        id: "shared-moodboard",
        source: "inspiration",
        from: "moodboard.png",
        materialNames: ["moodboard.png"],
      },
      {
        id: "said-handmade",
        source: "said",
        quote: "It should feel handmade.",
      },
      {
        id: "objected-neon",
        source: "objected",
        title: "No loud gradients",
        quote: "Neon gradients",
      },
    ],
  });
  expect(JSON.stringify(saved["design.overrides"])).not.toContain(
    "data:image/",
  );
}, 600_000);
