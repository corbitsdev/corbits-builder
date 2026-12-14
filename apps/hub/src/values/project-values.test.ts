import { expect, spyOn, test } from "bun:test";
import { Hono } from "hono";
import type { ValueDeclaration } from "@corbits-builder/plugin";
import { RequestError } from "../http/errors.ts";
import * as designTokens from "../artifacts/design-tokens.ts";
import { setThemeTokens } from "../artifacts/design-tweaks.ts";
import type { AccessEnv } from "../access/index.ts";
import type { ProjectRuns } from "../projects/project-runs.ts";
import type { ArtifactService } from "../artifacts/service.ts";
import { readProjectValues } from "./project-values.ts";
import { mountValueRoutes } from "./routes.ts";
import { createRunValues } from "./run-values.ts";

const STARTER = new URL(
  "../../../../plugins/designer/starter/.builder/designs/styles.css",
  import.meta.url,
);

const runner = { kind: "run", id: "run-1", tenantId: "tenant-1" } as const;

function harness(
  stored: string | undefined,
  saved: Record<string, string>[] = [],
) {
  let styles = stored;
  const app = new Hono<AccessEnv>();
  app.onError((error, c) => {
    if (error instanceof RequestError)
      return c.json({ code: error.code, ...error.details }, error.status);
    throw error;
  });
  app.use("*", async (c, next) => {
    c.set("tenant", { id: "tenant-1" } as AccessEnv["Variables"]["tenant"]);
    c.set("user", { id: "user-1" } as AccessEnv["Variables"]["user"]);
    await next();
  });
  const runs = {
    actionRun: async () => ({
      runId: "run-1",
      plugin: "coder",
      action: "build",
      status: "running" as const,
    }),
    managesProject: async () => true,
  } satisfies Pick<ProjectRuns, "actionRun" | "managesProject">;
  const artifacts = {
    projectState: async () => ({ styles, stored: {}, materials: [] }),
    // Stands in for the filed design's next version.
    saveStyleTokens: async (
      _actor: unknown,
      _project: string,
      tokens: Readonly<Record<string, string>>,
    ) => {
      saved.push({ ...tokens });
      styles = setThemeTokens(styles ?? "", tokens);
      return { updated: [], notified: [] };
    },
  } satisfies Pick<ArtifactService, "projectState" | "saveStyleTokens">;
  const merge = async () => {};
  mountValueRoutes(app, { artifacts, runs, merge });
  const runValues = createRunValues({ merge, artifacts, runs });
  return Object.assign(app, { runValues });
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
  const refused = await harness(undefined)
    .runValues.save(runner, "project-1", {
      values: { stack_language: "TypeScript" },
    })
    .catch((error: unknown) => error);
  expect(refused).toBeInstanceOf(RequestError);
  expect((refused as RequestError).status).toBe(403);
  expect((refused as RequestError).details).toMatchObject({
    issues: [{ path: "stack_language" }],
  });
  expect((refused as RequestError).code).toBe("run_value_not_written");
});

test("saving a value its schema refuses is refused", async () => {
  const response = await save(harness(undefined), { "look.font-primary": "" });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({
    code: "invalid_project_value",
    key: "look.font-primary",
  });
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
