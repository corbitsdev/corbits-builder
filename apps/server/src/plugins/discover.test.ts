import { describe, expect, test } from "bun:test";
import {
  CATALOG,
  isDirectorPlugin,
  isReadyPlan,
  type InstalledDirectorPlugin,
  type Plugin,
  type ReadyPlanPlugin,
} from "./catalog.ts";
import { foundBy } from "./discover.ts";

function directorFixture(
  template: InstalledDirectorPlugin,
  handle: string,
  when: string,
  actionCount: number,
): InstalledDirectorPlugin {
  const sampleAction = template.actions[0];
  if (sampleAction === undefined) {
    throw new Error("Expected director fixture template to have an action.");
  }
  const actions = Array.from({ length: actionCount }, (_, index) => ({
    ...sampleAction,
    plugin: handle,
    action: `act-${String(index + 1)}`,
    name: `${handle} act-${String(index + 1)}`,
    when: `${when} step ${String(index + 1)}`,
    description: `${when} detail ${String(index + 1)}`,
  }));
  return {
    ...template,
    label: handle,
    description: `${when} plugin`,
    builder: {
      ...template.builder,
      handle,
      when,
      description: `${when} plugin`,
    },
    actions,
  };
}

function planFixture(
  template: ReadyPlanPlugin,
  handle: string,
  when: string,
): ReadyPlanPlugin {
  return {
    ...template,
    label: handle,
    description: `${when} ready plan`,
    builder: {
      ...template.builder,
      handle,
      when,
      description: `${when} ready plan`,
    },
  };
}

describe("discover", () => {
  test("returns a matching ready-made plan alongside 5+ multi-action director plugins", () => {
    const directorTemplate = CATALOG.plugins.find(
      (plugin): plugin is InstalledDirectorPlugin =>
        isDirectorPlugin(plugin) && plugin.actions.length > 0,
    );
    const planTemplate = CATALOG.plugins.find(isReadyPlan);
    if (directorTemplate === undefined || planTemplate === undefined) {
      throw new Error("Expected catalog to contain director and plan plugins.");
    }

    const directors = Array.from({ length: 6 }, (_, index) =>
      directorFixture(
        directorTemplate,
        `tracker-helper-${String(index + 1)}`,
        "Manage tracker workflows, layout, charts, notifications, billing, and hosting.",
        5,
      ),
    );
    const plan = planFixture(
      planTemplate,
      "starter-blueprint",
      "The person wants a new tracker opened in a browser.",
    );
    const plugins: readonly Plugin[] = [...directors, plan];

    const found = foundBy(plugins, {
      query:
        "Build a new tracker with workflows, layout, charts, notifications, billing, and hosting",
    });
    const handles = found.map(({ builder }) => builder.handle);

    expect(found).toHaveLength(5);
    expect(handles).toContain("starter-blueprint");
  });

  test("returns up to 5 director plugins when no ready-made plan matches", () => {
    const directorTemplate = CATALOG.plugins.find(
      (plugin): plugin is InstalledDirectorPlugin =>
        isDirectorPlugin(plugin) && plugin.actions.length > 0,
    );
    const planTemplate = CATALOG.plugins.find(isReadyPlan);
    if (directorTemplate === undefined || planTemplate === undefined) {
      throw new Error("Expected catalog to contain director and plan plugins.");
    }

    const directors = Array.from({ length: 6 }, (_, index) =>
      directorFixture(
        directorTemplate,
        `analytics-${String(index + 1)}`,
        "Inspect warehouse queries and metrics.",
        3,
      ),
    );
    const unmatchedPlan = planFixture(
      planTemplate,
      "unrelated-plan",
      "Bake sourdough bread in a brick oven.",
    );

    const found = foundBy([...directors, unmatchedPlan], {
      query: "Inspect warehouse queries and metrics",
    });
    const handles = found.map(({ builder }) => builder.handle);

    expect(found).toHaveLength(5);
    expect(handles).not.toContain("unrelated-plan");
  });

  test("surfaces build-web-app on rich web app prompts with design, sign-off, and publishing terms", () => {
    const richPrompts = [
      "I need a sleek SaaS landing page and web application with custom branding, responsive layouts, stakeholder sign-off, and publishing",
      "I have a detailed spec for a new web app with auth, dashboard, billing, and notifications",
      "Build an online store application with product catalog, shopping cart, checkout flow, admin dashboard, design options, and search",
    ];

    for (const query of richPrompts) {
      const handles = foundBy(CATALOG.plugins, { query }).map(
        ({ builder }) => builder.handle,
      );
      expect(handles).toContain("build-web-app");
    }
  });
});
