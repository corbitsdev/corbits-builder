import { expect, test } from "bun:test";
import { type } from "arktype";
import { expect as browserExpect, type Page } from "@playwright/test";
import {
  execute,
  ok,
  openProject,
  results,
  say,
  turn,
  user,
  type ScriptedProject,
} from "./support/scripted-project.ts";
import { openWebApp } from "./support/web-app.ts";

// Places in the habit-tracker seed's newest mockup, minimal monochrome, by the words on them.
const HEADLINE = "75% Complete";
const STREAK = "18-day best streak";

const Answered = type({
  output: { comments: type({ text: "string" }).array() },
});

/** The enlarged first state of the review, with a way to tag a place in it. */
async function enlarge(page: Page) {
  await page.locator('[data-slot="review-state"] button').first().click();
  const review = page.locator('[data-slot="mockup-review"]');
  const frame = review.frameLocator("iframe");
  const field = review
    .locator('[data-slot="comment-card"]')
    .getByRole("textbox");
  const pins = frame.locator("[data-builder-pins]").getByRole("button");
  // The frame reports a tag by message, so the new pin's empty field shows a moment after the click.
  const tag = async (place: string) => {
    await frame.getByText(place).locator("visible=true").first().click();
    await browserExpect(field).toHaveValue("");
  };
  return { field, pins, tag };
}

/** The habit-tracker seed, whose coordinator opens the review when the person asks for it. */
const reviewProject = () =>
  openProject({
    start: { seed: "habit-tracker" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("Review"), execute("c_review", "designer", "review", {})),
          turn(results(ok("c_review", "execute")), say("Thanks.")),
        ],
      },
    },
  });

/** The web app signed in to the project's hub. */
const openWeb = (project: ScriptedProject) =>
  openWebApp(async (request) => {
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

/** A page of the web app, open on the project. */
async function openRoom(web: Awaited<ReturnType<typeof openWeb>>) {
  const page = await web.browser.newPage();
  await page.addInitScript(() =>
    sessionStorage.setItem("sb.model-setup.later", "1"),
  );
  await page.goto(web.url.href);
  await page.getByText("Daily Streak & Habit Tracker").first().click();
  return page;
}

test("a review that starts to wait over a document opens by itself, keeps the unsent words, and stays closed once closed", async () => {
  const project = await reviewProject();
  const web = await openWeb(project);
  try {
    const page = await openRoom(web);
    await page.getByRole("treeitem", { name: /Requirements/ }).click();
    await browserExpect(
      page.locator('[data-slot="room-project"]'),
    ).toBeVisible();
    const box = page.locator('[data-slot="prompt-input-field"] textarea');
    await box.fill("Not sent yet");

    await project.say("Review the design");
    await project.question();
    const sheet = page.locator('[data-slot="room-space-sheet"]');
    await browserExpect(
      sheet.locator('[data-slot="review-state"]').first(),
    ).toBeVisible();
    await browserExpect(box).toHaveValue("Not sent yet");

    await sheet.getByRole("button", { name: "Back to chat" }).click();
    await box.fill("Still not sent");
    await browserExpect(
      page.getByRole("button", { name: "Open", exact: true }),
    ).toBeVisible();
    await browserExpect(sheet).toHaveCount(0);
    await browserExpect(box).toHaveValue("Still not sent");
  } finally {
    await web.close();
    await project.close();
  }
}, 300_000);

test("words typed in a review comment survive a second tag, a reload and Send", async () => {
  const project = await reviewProject();
  const web = await openWeb(project);
  try {
    await project.say("Review the design");
    const asked = await project.question();
    const page = await openRoom(web);

    let it = await enlarge(page);
    await page.getByRole("button", { name: "Leave a comment" }).click();
    await it.tag(HEADLINE);
    await it.field.fill("Larger headline");
    await it.tag(STREAK);
    await it.field.fill("Name the streak");
    await page.reload();
    const tile = page
      .locator('[data-slot="review-state"]')
      .first()
      .frameLocator("iframe");
    const tilePin = tile.locator("[data-builder-pins] button").first();
    await browserExpect(tilePin).toHaveText("1");
    const pinBox = await tilePin.boundingBox();
    const placeBox = await tile.getByText(HEADLINE).first().boundingBox();
    if (pinBox === null || placeBox === null)
      throw new Error("The tile draws no pin on the headline.");
    // The pin's tip is its bottom-left corner.
    expect(
      Math.abs(pinBox.x - (placeBox.x + placeBox.width / 2)),
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(pinBox.y + pinBox.height - (placeBox.y + placeBox.height / 2)),
    ).toBeLessThanOrEqual(2);
    it = await enlarge(page);
    await browserExpect(it.pins).toHaveText(["1", "2"]);
    await page.getByRole("button", { name: /^Send/ }).click();

    const answer = await project.until("the review's answer", async () => {
      for (const question of await project.questions())
        if (
          question.signalName === asked.signalName &&
          question.status === "answered"
        )
          return question.answer;
      return undefined;
    });
    const texts = Answered.assert(answer).output.comments.map(
      ({ text }) => text,
    );
    expect(texts).toEqual(["Larger headline", "Name the streak"]);
  } finally {
    await web.close();
    await project.close();
  }
}, 300_000);
