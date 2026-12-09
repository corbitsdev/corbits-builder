import { expect, spyOn, test } from "bun:test";
import { Hono } from "hono";
import type { TenantEnv } from "@intx/hub-api";
import type { ValueDeclaration } from "@corbits-builder/plugin";
import { ProjectError } from "../projects/errors.ts";
import * as designTokens from "../artifacts/design-tokens.ts";
import { setThemeTokens } from "../artifacts/design-tweaks.ts";
import type { createArtifactService } from "../artifacts/service.ts";
import { readProjectValues } from "./project-values.ts";
import { mountValueRoutes } from "./routes.ts";

const BODY = '<body><main style="color: var(--foreground)">Today</main></body>';
const PAGE = `<!doctype html>\n<html lang="en">${BODY}</html>\n`;
const STARTER = new URL(
  "../../../../plugins/designer/starter/.builder/designs/styles.css",
  import.meta.url,
);

function harness(
  stored: string | undefined,
  saved: Record<string, string>[] = [],
) {
  let styles = stored;
  const app = new Hono<TenantEnv>();
  app.onError((error, c) => {
    if (error instanceof ProjectError)
      return c.json({ code: error.code, ...error.details }, error.status);
    throw error;
  });
  app.use("*", async (c, next) => {
    c.set("tenant", { id: "tenant-1" } as TenantEnv["Variables"]["tenant"]);
    c.set("principal", {
      id: "principal-1",
    } as TenantEnv["Variables"]["principal"]);
    await next();
  });
  const service = {
    projectState: async () => ({ styles, stored: {} }),
    actionRun: async () => ({ plugin: "coder", action: "build" }),
    // Stands in for the filed design's next version.
    saveStyleTokens: async (
      _actor: unknown,
      _project: string,
      tokens: Record<string, string>,
    ) => {
      saved.push(tokens);
      styles = setThemeTokens(styles ?? "", tokens);
    },
  } as unknown as ReturnType<typeof createArtifactService>;
  mountValueRoutes(
    app,
    { saveRunValues: async () => {}, saveStoredValues: async () => {} },
    service,
  );
  return app;
}

const fonts = "keys=look.font-primary,look.font-secondary";

test("a value that is not registered is refused", async () => {
  const response = await harness(undefined).request(
    "/project-1/values?keys=look.font-primary,look.font-heading",
  );
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({
    code: "unknown_project_value",
    key: "look.font-heading",
  });
});

const save = (app: ReturnType<typeof harness>, values: unknown) =>
  app.request("/project-1/values", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ values }),
  });

test("saving the primary font leads --font-sans with the stored fallbacks kept", async () => {
  const saved: Record<string, string>[] = [];
  const app = harness(await Bun.file(STARTER).text(), saved);
  const response = await save(app, { "look.font-primary": "Inter" });
  expect(response.status).toBe(200);
  expect(saved).toEqual([
    { "font-sans": '"Inter", "Open Sans", Roboto, Arial, sans-serif' },
  ]);
  expect(await response.json()).toEqual({
    values: { "look.font-primary": "Inter" },
  });
  const state = await (await app.request(`/project-1/values?${fonts}`)).json();
  expect(state).toEqual({
    values: {
      "look.font-primary": "Inter",
      "look.font-secondary": "Space Mono",
    },
  });
});

test("saving a value that is not registered is refused", async () => {
  const response = await save(harness(undefined), {
    "look.font-heading": "Inter",
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({
    code: "unknown_project_value",
    key: "look.font-heading",
  });
});

test("a run's misspelt value is refused with the names its action saves", async () => {
  const response = await harness(undefined).request("/project-1/run-values", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ values: { stack_language: "TypeScript" } }),
  });
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({
    code: "run_value_not_written",
    issues: [{ path: "stack_language" }],
  });
});

test("saving a value its schema refuses is refused", async () => {
  const response = await save(harness(undefined), { "look.font-primary": "" });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({
    code: "invalid_project_value",
    key: "look.font-primary",
  });
});

test.each([
  ["empty", 400, ""],
  ["only whitespace", 400, "  \n "],
  ["plain text with no tag", 400, "A dashboard of today's walks"],
  ["a page cut off before its end", 400, PAGE.replace("</html>", "")],
  ["a page with an empty body", 400, PAGE.replace(BODY, "<body> </body>")],
  ["a page with no body", 400, PAGE.replace(BODY, "")],
  ["a small page", 200, PAGE],
  [
    "a page with an upper case doctype",
    200,
    PAGE.replace("doctype", "DOCTYPE"),
  ],
  [
    "a page with a mixed case doctype",
    200,
    PAGE.replace("<!doctype html>", "<!Doctype HTML>"),
  ],
  [
    "a page with upper case tags",
    200,
    PAGE.replace("<html", "<HTML").replace("</html>", "</HTML>"),
  ],
  [
    "a page with a body that holds only a tag",
    200,
    PAGE.replace(BODY, "<body><main></main></body>"),
  ],
  ["a page at the size cap", 200, PAGE.padEnd(65_536)],
  ["a page over the size cap", 400, PAGE.padEnd(65_537)],
])("a sample page that is %s saves with status %d", async (_, status, page) => {
  const response = await save(harness(undefined), {
    "design.sample-html": page,
  });
  expect(response.status).toBe(status);
});

test("saving null never clears a filed design's token", async () => {
  const styled = await save(harness(await Bun.file(STARTER).text()), {
    "look.font-primary": null,
  });
  expect(styled.status).toBe(400);
  expect(await styled.json()).toMatchObject({
    code: "invalid_project_value",
    key: "look.font-primary",
  });
});

test("a read parses the filed design's styles once, and only for a styled value its reader may see", async () => {
  const declared = new Map<string, ValueDeclaration>([
    [
      "font",
      {
        about: "A font.",
        type: "text",
        style: { token: "font-sans", leads: true },
      },
    ],
    ["color", { about: "A color.", type: "text", style: { token: "primary" } }],
    [
      "ring",
      {
        about: "A secret.",
        type: "text",
        private: true,
        style: { token: "ring" },
      },
    ],
    ["note", { about: "A note.", type: "text" }],
  ]);
  const state = {
    styles: await Bun.file(STARTER).text(),
    stored: { note: "hi" },
    materials: [],
  };
  const parses = spyOn(designTokens, "declarations");
  expect(
    readProjectValues(["font", "color", "ring", "note"], state, declared),
  ).toEqual({
    font: "Red Hat Display",
    color: "#e98428",
    ring: "#9a5416",
    note: "hi",
  });
  expect(parses).toHaveBeenCalledTimes(1);
  parses.mockClear();
  readProjectValues(["ring", "note"], state, declared, false);
  expect(parses).not.toHaveBeenCalled();
  parses.mockRestore();
});
