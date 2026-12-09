import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { type } from "arktype";
import { sql } from "drizzle-orm";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import {
  chromium,
  expect as browserExpect,
  type Browser,
  type LaunchOptions,
  type Page,
} from "@playwright/test";
import { PreferenceRegistry } from "@corbits-builder/schemas/preferences";
import {
  SettingsReceipt,
  SettingsRecord,
} from "@corbits-builder/schemas/settings";
import { PANEL_FOLDER } from "./support/panel-plugin.ts";

const Identified = type({ id: "string > 0" }).array();
const Workspaces = type({ data: Identified });

const { startInProcessHub } = await import("./support/in-process-hub.ts");

let hub: Awaited<ReturnType<typeof startInProcessHub>>;
let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
let path: string;
let settingsTenantId: string;
// The workspace the browser opens: the person's oldest, since none is chosen.
let workspaceId: string;
let registry: PreferenceRegistry;
let dist: string;

beforeAll(async () => {
  dist = await mkdtemp(join(tmpdir(), "builder-settings-ui-"));
  const build = Bun.spawn(
    ["bun", "run", "--cwd", "apps/web", "build", "--outDir", dist],
    {
      cwd: resolve(import.meta.dir, "../.."),
      env: { ...process.env, NODE_ENV: "production" },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [status, output, errors] = await Promise.all([
    build.exited,
    new Response(build.stdout).text(),
    new Response(build.stderr).text(),
  ]);
  if (status !== 0) throw new Error(`Web build failed: ${output}\n${errors}`);
  hub = await startInProcessHub();
  const workspace = type({ id: "string > 0" }).assert(
    await (
      await hub.call("POST", "/api/workspaces", { name: "Settings test" })
    ).json(),
  );
  settingsTenantId = workspace.id;
  path = `/api/tenants/${workspace.id}/settings`;
  const [oldest] = Workspaces.assert(
    await hub.json(hub.call("GET", "/api/workspaces")),
  ).data;
  if (oldest === undefined) throw new Error("The person has no workspace");
  workspaceId = oldest.id;
  registry = PreferenceRegistry.assert(
    await (await hub.call("GET", `${path}/preferences`)).json(),
  );
  // This proxy uses a fixed test session, so sign-out only verifies returning to the sign-in screen.
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname.startsWith("/api/")) {
        if (request.method === "GET")
          return hub.call("GET", url.pathname + url.search);
        if (request.method !== "POST")
          return new Response(null, { status: 405 });
        return hub.call(
          "POST",
          url.pathname + url.search,
          type("object").assert(await request.json()),
        );
      }
      const filename = resolve(dist, `.${url.pathname}`);
      if (filename !== dist && !filename.startsWith(dist + sep))
        return new Response(null, { status: 404 });
      const file = Bun.file(filename);
      if (url.pathname !== "/" && (await file.exists()))
        return new Response(file);
      return new Response(Bun.file(resolve(dist, "index.html")));
    },
  });
  const executablePath = process.env["PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"];
  const launch: LaunchOptions = {};
  if (executablePath) launch.executablePath = executablePath;
  browser = await chromium.launch(launch);
}, 120_000);

beforeEach(async () => {
  const before = await readPreferences();
  const response = await hub.call("POST", `${path}/me/save`, {
    command: "save_settings",
    idempotencyKey: crypto.randomUUID(),
    fields: {
      preferences: {
        value: {},
        baseVersion: before.version,
      },
    },
  });
  const receipt = SettingsReceipt.assert(await response.json());
  expect(receipt.conflicts).toEqual([]);
  expect(receipt.record.fields.preferences!.value).toEqual({});
});

afterAll(async () => {
  await browser?.close();
  await server?.stop(true);
  await hub?.close();
  if (dist) await rm(dist, { recursive: true, force: true });
  await rm(PANEL_FOLDER, { recursive: true, force: true });
});

async function openSettings(page: Page) {
  await page.addInitScript(() =>
    sessionStorage.setItem("sb.model-setup.later", "1"),
  );
  await page.goto(`${server.url}?view=settings&tab=preferences`);
  await browserExpect(
    page.locator("#preference-row-replies button").first(),
  ).toBeEnabled();
}

async function readPreferences(scope = `${path}/me`) {
  return SettingsRecord.assert(await hub.json(hub.call("GET", scope))).fields
    .preferences!;
}

// Saves preferences on their current version, as the Settings page does.
async function savePreferences(scope: string, value: Record<string, string>) {
  const before = await readPreferences(scope);
  const saving = hub.call("POST", `${scope}/save`, {
    command: "save_settings",
    idempotencyKey: crypto.randomUUID(),
    fields: { preferences: { value, baseVersion: before.version } },
  });
  const receipt = SettingsReceipt.assert(await hub.json(saving));
  expect(receipt.conflicts).toEqual([]);
}

async function choose(page: Page, id: string, choice: string) {
  const preference = registry.preferences.find((entry) => entry.id === id)!;
  const row = page.locator(`#preference-row-${id}`);
  if (preference.ends) {
    const index = preference.options.findIndex(
      (option) => option.id === choice,
    );
    await row.getByRole("slider").focus();
    await page.keyboard.press("Home");
    for (let stop = 0; stop < index; stop++)
      await page.keyboard.press("ArrowRight");
  } else {
    await row
      .getByRole("radio", {
        name: preference.options.find((option) => option.id === choice)!.label,
        exact: true,
      })
      .click();
  }
  await browserExpect(row.getByText("Saved", { exact: true })).toBeVisible();
  await browserExpect
    .poll(async () => (await readPreferences()).value?.[id])
    .toBe(choice);
}

// The panel's saved settings; nothing is saved until a save names the plugin.
async function readPanel() {
  const { plugins } = SettingsRecord.assert(
    await hub.json(
      hub.call("GET", `/api/tenants/${workspaceId}/settings/tenant`),
    ),
  ).fields;
  const saved = plugins?.["panel"];
  if (saved === undefined) return { value: {}, version: 0 };
  return saved;
}

// Saves the panel's settings on its current version, as the Settings page does.
async function savePanel(value: Record<string, unknown>) {
  const before = await readPanel();
  const saving = hub.call(
    "POST",
    `/api/tenants/${workspaceId}/settings/tenant/save`,
    {
      command: "save_settings",
      idempotencyKey: crypto.randomUUID(),
      fields: { plugins: { panel: { value, baseVersion: before.version } } },
    },
  );
  const receipt = SettingsReceipt.assert(await hub.json(saving));
  expect(receipt.conflicts).toEqual([]);
}

// Opens the Plugins tab and returns the panel's settings group.
async function openPanel(page: Page) {
  await page.addInitScript(() =>
    sessionStorage.setItem("sb.model-setup.later", "1"),
  );
  await page.goto(`${server.url}?view=settings&tab=plugins`);
  const group = page.locator('[data-slot="settings-group"]', {
    has: page.getByRole("heading", { name: "Review panel", exact: true }),
  });
  await browserExpect(group).toBeVisible();
  return group;
}

test("selected settings choices keep their option names for assistive technology", async () => {
  const page = await browser.newPage();
  try {
    await openSettings(page);
    for (const group of await page.getByRole("radiogroup").all()) {
      const selected = group.getByRole("radio", { checked: true });
      await browserExpect(selected).toHaveAccessibleName(
        (await selected.innerText()).trim(),
      );
    }
  } finally {
    await page.close();
  }
}, 30_000);

test("settings fit phone, narrow desktop and full desktop widths", async () => {
  const page = await browser.newPage();
  try {
    await openSettings(page);
    // Measure the embedded font rather than whichever fallback shows until it swaps in.
    await page
      .locator("html")
      .evaluate(
        async (element: {
          ownerDocument: { fonts: { ready: Promise<unknown> } };
        }) => {
          await element.ownerDocument.fonts.ready;
        },
      );
    for (const width of [320, 390, 560, 561, 600, 640, 700, 768, 1100]) {
      await page.setViewportSize({ width, height: 1000 });
      const content = await page
        .locator("html")
        .evaluate((element: { scrollWidth: number }) => element.scrollWidth);
      const rows = await page.locator('[data-slot="settings-row"]').evaluateAll(
        (
          elements: {
            scrollWidth: number;
            clientWidth: number;
            textContent: string | null;
          }[],
        ) =>
          elements
            .filter((row) => row.scrollWidth > row.clientWidth + 1)
            .map((row) => ({
              text: row.textContent,
              width: row.clientWidth,
              content: row.scrollWidth,
            })),
      );
      expect(content, `page at ${width}px`).toBeLessThanOrEqual(width);
      expect(rows, `rows at ${width}px`).toEqual([]);
    }
  } finally {
    await page.close();
  }
}, 30_000);

test("a conflict adopts newer settings even for choices already saved in this tab", async () => {
  const page = await browser.newPage();
  try {
    await openSettings(page);
    await choose(page, "replies", "detailed");
    const before = await readPreferences();
    await hub.call("POST", `${path}/me/save`, {
      command: "save_settings",
      idempotencyKey: crypto.randomUUID(),
      fields: {
        preferences: {
          value: { ...before.value, replies: "concise" },
          baseVersion: before.version,
        },
      },
    });
    await page
      .locator("#preference-row-technical")
      .getByRole("radio", { name: "Technical", exact: true })
      .click();
    await browserExpect(
      page
        .locator("#preference-row-technical")
        .getByText("Not saved", { exact: true }),
    ).toBeVisible();
    await browserExpect(
      page
        .locator("#preference-row-replies")
        .getByRole("radio", { checked: true }),
    ).toHaveText("Concise");
    await choose(page, "technical", "yes");
    expect((await readPreferences()).value?.["replies"]).toBe("concise");
  } finally {
    await page.close();
  }
}, 30_000);

test("every registered preference option saves through the hub and survives reopening Settings", async () => {
  const page = await browser.newPage();
  try {
    await openSettings(page);
    for (const preference of registry.preferences) {
      for (const option of preference.options) {
        await choose(page, preference.id, option.id);
        await page.reload();
        const row = page.locator(`#preference-row-${preference.id}`);
        if (preference.ends) {
          await browserExpect(row.getByRole("slider")).toHaveAttribute(
            "aria-valuetext",
            option.label,
          );
        } else {
          await browserExpect(
            row.getByRole("radio", { name: option.label, exact: true }),
          ).toBeChecked();
        }
      }
    }
  } finally {
    await page.close();
  }
}, 120_000);

test("a preference changed just before a reload shows the new choice", async () => {
  const page = await browser.newPage();
  try {
    await openSettings(page);
    await choose(page, "replies", "detailed");
    await page.waitForTimeout(2_000);
    // Hold open the window in which the disk copy is older than the hub's.
    await page.evaluate(() => {
      Object.defineProperty(
        Reflect.get(globalThis, "IDBObjectStore").prototype,
        "put",
        {
          value() {
            throw new Error("Cache write paused");
          },
        },
      );
    });
    await choose(page, "replies", "concise");
    await page.reload();
    await browserExpect(
      page
        .locator("#preference-row-replies")
        .getByRole("radio", { name: "Concise", exact: true }),
    ).toBeChecked();
  } finally {
    await page.close();
  }
}, 30_000);

test("rapid changes save one at a time and keep the most recent choices", async () => {
  const page = await browser.newPage();
  try {
    await openSettings(page);
    await choose(page, "replies", "detailed");
    await choose(page, "technical", "yes");
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const versions: number[] = [];
    await page.route("**/settings/me/save", async (route) => {
      versions.push(
        route.request().postDataJSON().fields.preferences.baseVersion,
      );
      if (versions.length === 1) await gate;
      await route.continue();
    });
    const replies = page.locator("#preference-row-replies");
    await replies.getByRole("radio", { name: "Concise", exact: true }).click();
    await browserExpect(
      replies.getByText("Saving…", { exact: true }),
    ).toBeVisible();
    await replies.getByRole("radio", { name: "Detailed", exact: true }).click();
    await page
      .locator("#preference-row-technical")
      .getByRole("radio", { name: "Plain", exact: true })
      .click();
    expect(versions).toHaveLength(1);
    release();
    await browserExpect
      .poll(async () => (await readPreferences()).value)
      .toMatchObject({ replies: "detailed", technical: "no" });
    await browserExpect(
      page
        .locator("#preference-row-technical")
        .getByText("Saved", { exact: true }),
    ).toBeVisible();
    expect(versions).toHaveLength(3);
    expect(versions[1]).toBe(versions[0]! + 1);
    expect(versions[2]).toBe(versions[1]! + 1);
    await page.reload();
    await browserExpect(
      replies.getByRole("radio", { name: "Detailed", exact: true }),
    ).toBeChecked();
  } finally {
    await page.close();
  }
}, 30_000);

test("a failed save restores each preference and a later retry can save", async () => {
  const page = await browser.newPage();
  try {
    await openSettings(page);
    for (const preference of registry.preferences) {
      const before = await readPreferences();
      const oldChoice = before.value?.[preference.id] ?? preference.default;
      const option = preference.options.find(
        (option) => option.id !== oldChoice,
      )!;
      await page.route("**/settings/me/save", (route) =>
        route.fulfill({ status: 503, body: "Unavailable" }),
      );
      const row = page.locator(`#preference-row-${preference.id}`);
      if (preference.ends) {
        await row.getByRole("slider").focus();
        let key = "End";
        if (option.id === preference.options[0]!.id) key = "Home";
        await page.keyboard.press(key);
      } else {
        await row
          .getByRole("radio", { name: option.label, exact: true })
          .click();
      }
      await browserExpect(
        row.getByText("Not saved", { exact: true }),
      ).toBeVisible();
      if (preference.ends) {
        await browserExpect(row.getByRole("slider")).toHaveAttribute(
          "aria-valuetext",
          preference.options.find((option) => option.id === oldChoice)!.label,
        );
      } else {
        await browserExpect(
          row.getByRole("radio", {
            name: preference.options.find((option) => option.id === oldChoice)!
              .label,
            exact: true,
          }),
        ).toBeChecked();
      }
      expect(await readPreferences()).toEqual(before);
      await page.unroute("**/settings/me/save");
      await choose(page, preference.id, option.id);
    }
  } finally {
    await page.close();
  }
}, 90_000);

test("dropping the design concepts preference from stored settings lets personal and project preferences save again", async () => {
  const seeded = await hub.seedProject("Design concepts preference");
  const scopes = [
    { path: `${path}/me`, tenantId: settingsTenantId },
    {
      path: `/api/tenants/${seeded.person.tenantId}/settings/projects/${seeded.projectId}`,
      tenantId: seeded.person.tenantId,
    },
  ];
  for (const scope of scopes) {
    await savePreferences(scope.path, { nitpicky: "yes" });
    // As a person's or project's preferences were stored while the preference was offered.
    await hub.db.execute(
      sql`update sb_settings set fields = jsonb_set(fields, '{preferences,value,design_concepts}', '"three"') where tenant_id = ${scope.tenantId} and scope_key <> 'tenant'`,
    );
    const stored = { nitpicky: "yes", design_concepts: "three" };
    expect((await readPreferences(scope.path)).value).toEqual(stored);
    // The interface sends back the whole stored map, so a stored pick refuses every save.
    await expect(savePreferences(scope.path, stored)).rejects.toThrow(
      "unknown_preference",
    );
  }

  const migration = await readFile(
    resolve(
      import.meta.dir,
      "../../apps/hub/src/db/migrations/0045_drop_design_concepts.sql",
    ),
    "utf8",
  );
  for (const statement of migration.split("--> statement-breakpoint"))
    await hub.db.execute(sql.raw(statement));

  for (const scope of scopes) {
    expect((await readPreferences(scope.path)).value).toEqual({
      nitpicky: "yes",
    });
    await savePreferences(scope.path, { nitpicky: "yes" });
  }
});

test("reviewers saved in Settings survive a reload and are the share form's saved reviewers in every project", async () => {
  const page = await browser.newPage();
  try {
    await page.addInitScript(() =>
      sessionStorage.setItem("sb.model-setup.later", "1"),
    );
    await page.goto(`${server.url}?view=settings&tab=plugins`);
    const group = page.locator('[data-slot="settings-group"]', {
      has: page.getByRole("heading", {
        name: "Stakeholder approvals",
        exact: true,
      }),
    });
    await browserExpect(group).toBeVisible();
    await group
      .getByRole("button", { name: "Add to Saved reviewers", exact: true })
      .click();
    await page.keyboard.type("Priya Nair");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Budget approver");
    await page.keyboard.press("Tab");
    await browserExpect(group.getByRole("status")).toHaveText("Saved");
    await page.reload();
    const row = group
      .getByRole("list", { name: "Saved reviewers", exact: true })
      .getByRole("button")
      .filter({ hasText: "Priya Nair" });
    await browserExpect(row).toBeVisible();
    await row.click();
    await browserExpect(
      group.getByRole("textbox", { name: "Name", exact: true }),
    ).toHaveValue("Priya Nair");

    const saved = SettingsRecord.assert(
      await hub.json(
        hub.call("GET", `/api/tenants/${workspaceId}/settings/tenant`),
      ),
    ).fields.plugins?.["stakeholder-approvals"];
    expect(saved?.value["reviewers"]).toEqual([
      {
        id: expect.any(String),
        name: "Priya Nair",
        persona: "Budget approver",
      },
    ]);
  } finally {
    await page.close();
  }
}, 60_000);

test("an older failed save cannot discard a newer click of the same option", async () => {
  const page = await browser.newPage();
  try {
    await openSettings(page);
    await choose(page, "replies", "detailed");
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let requests = 0;
    await page.route("**/settings/me/save", async (route) => {
      requests++;
      if (requests === 1) {
        await gate;
        await route.fulfill({ status: 503, body: "Unavailable" });
      } else {
        await route.continue();
      }
    });
    const row = page.locator("#preference-row-replies");
    await row.getByRole("radio", { name: "Concise", exact: true }).click();
    await browserExpect(
      row.getByText("Saving…", { exact: true }),
    ).toBeVisible();
    await row.getByRole("radio", { name: "Detailed", exact: true }).click();
    await row.getByRole("radio", { name: "Concise", exact: true }).click();
    release();
    await browserExpect
      .poll(async () => (await readPreferences()).value?.["replies"])
      .toBe("concise");
    await browserExpect(row.getByText("Saved", { exact: true })).toBeVisible();
    expect(requests).toBe(2);
  } finally {
    await page.close();
  }
}, 30_000);

test("a registry read failure leaves browser settings usable", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.route("**/settings/preferences", (route) =>
      route.fulfill({ status: 503, body: "Unavailable" }),
    );
    await page.addInitScript(() =>
      sessionStorage.setItem("sb.model-setup.later", "1"),
    );
    await page.goto(`${server.url}?view=settings&tab=preferences`);
    await browserExpect(
      page.getByText("Service Unavailable", { exact: true }),
    ).toBeVisible();
    const dark = page
      .getByRole("radiogroup", { name: "Theme", exact: true })
      .getByRole("radio", { name: "Dark", exact: true });
    await dark.click();
    await browserExpect(dark).toBeChecked();
    await browserExpect(page.locator("html")).toHaveClass(/dark/);
    await page.reload();
    await browserExpect(
      page.getByText("Service Unavailable", { exact: true }),
    ).toBeVisible();
    await browserExpect(dark).toBeChecked();
    await browserExpect(page.locator("html")).toHaveClass(/dark/);
    await page.unroute("**/settings/preferences");
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await browserExpect(dark).toBeChecked();
    await browserExpect(
      page.locator("#preference-row-replies").getByRole("radio").first(),
    ).toBeEnabled();
  } finally {
    await context.close();
  }
}, 30_000);

test.each(["preferences", "me"])(
  "an empty cache holds the preferences body until %s loads",
  async (endpoint) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const release = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    try {
      await page.route(`**/settings/${endpoint}`, async (route) => {
        requested.resolve();
        await release.promise;
        await route.continue();
      });
      await page.addInitScript(() =>
        sessionStorage.setItem("sb.model-setup.later", "1"),
      );
      await page.goto(`${server.url}?view=settings&tab=preferences`);
      await requested.promise;
      await browserExpect(
        page.getByText("Reading your preferences…", { exact: true }),
      ).toBeVisible();
      await browserExpect(
        page.getByRole("radiogroup", { name: "Theme", exact: true }),
      ).toHaveCount(0);
      await browserExpect(
        page.getByRole("button", { name: "Sign out", exact: true }),
      ).toHaveCount(0);
      await browserExpect(
        page.locator("#preference-row-technical"),
      ).toHaveCount(0);
      release.resolve();
      await choose(page, "technical", "yes");
    } finally {
      release.resolve();
      await context.close();
    }
  },
  30_000,
);

test("returning to Preferences keeps cached content during a delayed refresh", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const release = Promise.withResolvers<void>();
  const requested = Promise.withResolvers<void>();
  try {
    await page.clock.install();
    await openSettings(page);
    const row = page.locator("#preference-row-replies");
    const before = await row.boundingBox();
    await page.getByRole("tab", { name: "Profiles", exact: true }).click();
    await page.clock.fastForward(6_000);
    await page.route("**/settings/preferences", async (route) => {
      requested.resolve();
      await release.promise;
      await route.continue();
    });
    await page.getByRole("tab", { name: "Preferences", exact: true }).click();
    await requested.promise;
    await browserExpect(row).toBeVisible();
    await browserExpect(
      page.getByText("Reading your preferences…", { exact: true }),
    ).toHaveCount(0);
    expect(await row.boundingBox()).toEqual(before);
    await browserExpect(
      page.getByRole("radiogroup", { name: "Theme", exact: true }),
    ).toBeVisible();
    release.resolve();
  } finally {
    release.resolve();
    await context.close();
  }
}, 30_000);

test("keyboard choices keep focus and save the selected option", async () => {
  const page = await browser.newPage();
  try {
    await openSettings(page);
    const row = page.locator("#preference-row-replies");
    const selected = row.getByRole("radio", { checked: true });
    const previous = (await selected.innerText()).trim();
    await selected.focus();
    await page.keyboard.press("ArrowRight");
    await browserExpect(selected).toBeFocused();
    const next = (await selected.innerText()).trim();
    expect(next).not.toBe(previous);
    await browserExpect(row.getByText("Saved", { exact: true })).toBeVisible();
    await browserExpect
      .poll(async () => (await readPreferences()).value?.["replies"])
      .toBe(next.toLowerCase());
    await page.keyboard.press("ArrowLeft");
    await browserExpect(selected).toHaveAccessibleName(previous);
    await browserExpect(selected).toBeFocused();
    await browserExpect
      .poll(async () => (await readPreferences()).value?.["replies"])
      .toBe(previous.toLowerCase());
  } finally {
    await page.close();
  }
}, 30_000);

test("plugin settings save from Settings and stay editable while the plugin is off", async () => {
  await savePanel({});
  const page = await browser.newPage();
  try {
    const group = await openPanel(page);
    await group
      .getByRole("switch", { name: "Review panel: Enabled", exact: true })
      .click();
    await browserExpect
      .poll(async () => (await readPanel()).value["enabled"])
      .toBe(false);
    await group
      .getByRole("switch", {
        name: "Review panel: Strict reviews",
        exact: true,
      })
      .click();
    await browserExpect
      .poll(async () => (await readPanel()).value["strict"])
      .toBe(true);
    await browserExpect(group.getByRole("status")).toHaveText("Saved");
    const reopened = await openPanel(page);
    await browserExpect(
      reopened.getByRole("switch", {
        name: "Review panel: Enabled",
        exact: true,
      }),
    ).toHaveAttribute("aria-checked", "false");
    await browserExpect(
      reopened.getByRole("switch", {
        name: "Review panel: Strict reviews",
        exact: true,
      }),
    ).toHaveAttribute("aria-checked", "true");
  } finally {
    await page.close();
  }
}, 60_000);

test("list rows are added, edited and removed by keyboard", async () => {
  await savePanel({});
  const page = await browser.newPage();
  try {
    const group = await openPanel(page);
    const add = group.getByRole("button", {
      name: "Add to Reviewers",
      exact: true,
    });
    await add.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.type("Ada");
    await page.keyboard.press("Tab");
    await browserExpect(
      group.getByText("Not saved until each row is filled in"),
    ).toBeVisible();
    await page.keyboard.type("Budget approver");
    await page.keyboard.press("Tab");
    await browserExpect
      .poll(async () => (await readPanel()).value["reviewers"])
      .toEqual([
        {
          id: browserExpect.any(String),
          name: "Ada",
          persona: "Budget approver",
        },
      ]);
    const [saved] = Identified.assert((await readPanel()).value["reviewers"]);
    if (saved === undefined) throw new Error("The reviewer was not saved");
    const email = group.getByRole("textbox", { name: "Email (optional)" });
    await browserExpect(email).toBeFocused();
    await page.keyboard.type("ada@example.com");
    await page.keyboard.press("Enter");
    await browserExpect
      .poll(async () => (await readPanel()).value["reviewers"])
      .toEqual([
        {
          id: saved.id,
          name: "Ada",
          persona: "Budget approver",
          email: "ada@example.com",
        },
      ]);
    await group
      .getByRole("button", { name: "Remove Ada", exact: true })
      .focus();
    await page.keyboard.press("Enter");
    await browserExpect(add).toBeFocused();
    await browserExpect
      .poll(async () => (await readPanel()).value["reviewers"])
      .toEqual([]);
  } finally {
    await page.close();
  }
}, 60_000);

test("removing a row keeps focus in the list when the next row is a form", async () => {
  await savePanel({
    reviewers: [{ id: "r-ada", name: "Ada", persona: "CTO" }],
  });
  const page = await browser.newPage();
  try {
    const group = await openPanel(page);
    const add = group.getByRole("button", {
      name: "Add to Reviewers",
      exact: true,
    });
    await add.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.type("Bo");
    await page.keyboard.press("Tab");
    await browserExpect(
      group.getByText("Not saved until each row is filled in"),
    ).toBeVisible();
    await group
      .getByRole("list", { name: "Reviewers", exact: true })
      .getByRole("button")
      .filter({ hasText: "Ada" })
      .click();
    await group
      .getByRole("button", { name: "Remove Ada", exact: true })
      .focus();
    await page.keyboard.press("Enter");
    await browserExpect(add).toBeFocused();
  } finally {
    await page.close();
  }
}, 60_000);

test("a plugin settings conflict shows an error and the newer saved settings", async () => {
  await savePanel({});
  const page = await browser.newPage();
  try {
    const group = await openPanel(page);
    const elsewhere = { id: "r-elsewhere", name: "Bo", persona: "CTO" };
    await savePanel({ reviewers: [elsewhere] });
    const strict = group.getByRole("switch", {
      name: "Review panel: Strict reviews",
      exact: true,
    });
    await strict.click();
    await browserExpect(
      page.getByText("That step could not finish.", { exact: true }),
    ).toBeVisible();
    await browserExpect(
      group.getByText("Not saved", { exact: true }),
    ).toBeVisible();
    await browserExpect(strict).toHaveAttribute("aria-checked", "false");
    await browserExpect(
      group
        .getByRole("list", { name: "Reviewers", exact: true })
        .getByRole("button")
        .filter({ hasText: "Bo" }),
    ).toBeVisible();
    expect((await readPanel()).value).toEqual({ reviewers: [elsewhere] });
  } finally {
    await page.close();
  }
}, 60_000);

test("plugin settings keep the last of rapid changes", async () => {
  await savePanel({});
  const page = await browser.newPage();
  try {
    const group = await openPanel(page);
    const strict = group.getByRole("switch", {
      name: "Review panel: Strict reviews",
      exact: true,
    });
    for (let click = 0; click < 5; click++) await strict.click();
    await browserExpect
      .poll(async () => (await readPanel()).value["strict"])
      .toBe(true);
    await browserExpect(
      group.getByText("Saved", { exact: true }),
    ).toBeVisible();
    await browserExpect(strict).toHaveAttribute("aria-checked", "true");
    await browserExpect(
      group.getByText("These settings changed somewhere else."),
    ).toHaveCount(0);
  } finally {
    await page.close();
  }
}, 60_000);

test("settings tabs open, and sign-out returns to the sign-in screen even when the hub fails", async () => {
  const page = await browser.newPage();
  try {
    await openSettings(page);
    for (const name of [
      "Providers",
      "Profiles",
      "Collaborators",
      "About",
      "Preferences",
    ]) {
      await page.getByRole("tab", { name, exact: true }).click();
      await browserExpect(
        page.getByRole("tab", { name, exact: true }),
      ).toHaveAttribute("aria-selected", "true");
    }
    await page.route("**/api/auth/sign-out", (route) =>
      route.fulfill({ status: 503, json: { message: "Try again" } }),
    );
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await browserExpect(
      page.getByRole("heading", { name: "Welcome back", exact: true }),
    ).toBeVisible();
    await page.unroute("**/api/auth/sign-out");
    await openSettings(page);
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await browserExpect(
      page.getByRole("heading", { name: "Welcome back", exact: true }),
    ).toBeVisible();
  } finally {
    await page.close();
  }
}, 30_000);
