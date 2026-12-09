import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { createArtifact } from "@corbits/artifacts";
import { principal } from "@intx/db/schema";
import {
  expect as browserExpect,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  execute,
  ok,
  openProject,
  refused,
  results,
  say,
  turn,
  user,
  type ScriptedProject,
} from "./support/scripted-project.ts";
import { openWebApp } from "./support/web-app.ts";

const READY = "Tell me when to show the designs.";
const NO_SAMPLE = "The sample page comes first.";
const TAKEN = "Corner bakery it is.";
const SAMPLE = "design.sample-html";
const PAGE = `<!doctype html>
<html lang="en">
<head><style>body { background: var(--background); color: var(--foreground); font-family: var(--font-sans); }</style></head>
<body><main><h1>Today's walks</h1><p>Biscuit, 9:00, Elm Park</p></main></body>
</html>
`;

const cornerBakery: unknown = await Bun.file(
  resolve(
    import.meta.dir,
    "../../plugins/designer/tokens/corner-bakery.tokens.json",
  ),
).json();

const designApplication = (id: string) =>
  execute(id, "designer", "design-application", {});

// Files a document of the kind as the project's person, as a run that wrote it would.
async function fileAs(project: ScriptedProject, kind: string, content: string) {
  const [person] = await project.hub.db
    .select({ principalId: principal.id })
    .from(principal)
    .where(
      and(eq(principal.tenantId, project.tenantId), eq(principal.kind, "user")),
    );
  if (person === undefined) throw new Error("The project has no person");
  const scope = { tenantId: project.tenantId, ...person };
  await project.hub.db.transaction((tx) =>
    createArtifact(tx, {
      scope,
      ownerPrincipalId: scope.principalId,
      kind,
      title: kind,
      content,
      source: { origin: "workflow" },
    }),
  );
}

test("design-application opens only once the sample page is saved, and taking a quick design saves its id and tokens", async () => {
  const project = await openProject({
    start: { idea: "A dog-walking app for walkers.", title: "Walks" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("dog-walking"), say(READY)),
          turn(user("Show the designs"), designApplication("c_early")),
          turn(results(refused("c_early", "execute")), say(NO_SAMPLE)),
          turn(user("Show them now"), designApplication("c_open")),
          turn(results(ok("c_open", "execute")), say(TAKEN)),
        ],
      },
    },
  });
  try {
    await project.heard(READY);
    await fileAs(project, "product_requirements", "# Walks");
    await project.say("Show the designs.");
    await project.heard(NO_SAMPLE);
    expect(
      (await project.questions()).filter(({ status }) => status === "open"),
    ).toEqual([]);

    const saved = await project.call("POST", `${project.path}/values`, {
      values: { [SAMPLE]: PAGE },
    });
    expect(saved.status).toBe(200);
    await project.say("Show them now.");
    const asked = await project.question();
    expect(asked.asked).toMatchObject({
      plugin: "designer",
      action: "design-application",
    });
    const answered = await project.answer(asked.signalName, {
      output: { path: "quick", design: "corner-bakery" },
    });
    expect(answered.status).toBe(200);
    await project.heard(TAKEN);
    expect(await project.values(["design.theme", "design.tokens"])).toEqual({
      "design.theme": "corner-bakery",
      "design.tokens": { "corner-bakery": cornerBakery },
    });
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("in the room, the box asks about inspiration, shows a picked design as a chip that clears it, and sends the pick", async () => {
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
    await fileAs(project, "product_requirements", "# Walks");
    await project.call("POST", `${project.path}/values`, {
      values: { [SAMPLE]: PAGE },
    });
    await project.say("Show the designs.");
    await project.question();

    const page = await web.browser.newPage();
    await page.addInitScript(() =>
      sessionStorage.setItem("sb.model-setup.later", "1"),
    );
    await page.goto(web.url.href);
    await page.getByText("Walks").first().click();
    const ways = page.locator('[data-slot="screen-ask"]').getByRole("radio");
    const chip = page.locator('[data-slot="box-token"]');
    const send = page.locator('[data-slot="prompt-input-submit"]');
    const card = page.getByRole("radio", { name: "Corner bakery" });
    await browserExpect(ways).toHaveCount(3);
    await browserExpect(send).toBeDisabled();

    await card.click();
    await browserExpect(ways.first()).toBeChecked();
    await browserExpect(chip).toContainText("Corner bakery");
    await browserExpect(send).toBeEnabled();

    await chip.getByRole("button").click();
    await browserExpect(chip).toHaveCount(0);
    await browserExpect(card).not.toBeChecked();
    await browserExpect(ways.first()).toBeChecked();
    await browserExpect(send).toBeDisabled();
    // The host keeps the draft only while it fits the answer's schema, so the cleared pick must
    // come back after a reload, and another way must hold.
    await page.reload();
    await browserExpect(ways.first()).toBeChecked();
    await browserExpect(chip).toHaveCount(0);
    await ways.last().click();
    await browserExpect(ways.last()).toBeChecked();
    await browserExpect(send).toBeDisabled();

    await card.click();
    await browserExpect(ways.first()).toBeChecked();
    await browserExpect(chip).toContainText("Corner bakery");
    await send.click();
    await project.heard(TAKEN);
    expect(await project.values(["design.theme", "design.tokens"])).toEqual({
      "design.theme": "corner-bakery",
      "design.tokens": { "corner-bakery": cornerBakery },
    });
  } finally {
    await web.close();
    await project.close();
  }
}, 600_000);

// Opens the room on the design application over a project that has its sample page, then runs
// walk in the browser and checks the person's own set is saved under "custom" and is in use.
async function walkToCustomSet(
  walk: (page: Page, send: Locator) => Promise<void>,
) {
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
    await fileAs(project, "product_requirements", "# Walks");
    await project.call("POST", `${project.path}/values`, {
      values: { [SAMPLE]: PAGE },
    });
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
    const saved = await project.values(["design.theme", "design.tokens"]);
    expect(saved["design.theme"]).toBe("custom");
    expect(saved["design.tokens"]).toEqual({ custom: expect.any(Object) });
  } finally {
    await web.close();
    await project.close();
  }
}

// Picks the first card on a color or typography step, then goes on.
async function pickFirstOn(page: Page, step: string, send: Locator) {
  const cards = page.locator(`[data-step="${step}"]`).getByRole("radio");
  await browserExpect(send).toBeDisabled();
  await cards.first().click();
  await browserExpect(cards.first()).toBeChecked();
  await send.click();
}

test("in the room, the guided path walks the sliders, scorecard, color and typography to a saved custom set", async () => {
  await walkToCustomSet(async (page, send) => {
    const ways = page.locator('[data-slot="screen-ask"]').getByRole("radio");
    await browserExpect(ways).toHaveCount(3);
    await ways.nth(1).click();
    await browserExpect(ways.nth(1)).toBeChecked();
    await send.click();
    for (const step of ["sliders", "scorecard"]) {
      await browserExpect(page.locator(`[data-step="${step}"]`)).toBeVisible();
      await send.click();
    }
    await pickFirstOn(page, "color", send);
    await pickFirstOn(page, "typography", send);
  });
}, 600_000);

test("in the room, the inspiration path goes from ideas through color and typography to a saved custom set", async () => {
  await walkToCustomSet(async (page, send) => {
    const ways = page.locator('[data-slot="screen-ask"]').getByRole("radio");
    await browserExpect(ways).toHaveCount(3);
    await ways.last().click();
    await browserExpect(ways.last()).toBeChecked();
    await page
      .locator('[data-slot="prompt-input-field"] textarea')
      .fill("Warm paper and ink, like a corner bakery.");
    await send.click();
    await pickFirstOn(page, "color", send);
    await pickFirstOn(page, "typography", send);
  });
}, 600_000);
