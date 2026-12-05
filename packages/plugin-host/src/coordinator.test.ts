import { expect, test } from "bun:test";
import type { PlanViewStep } from "@corbits-builder/schemas/plan";
import type { Catalog } from "./catalog.ts";
import {
  execute,
  executePause,
  INPUT_SCHEMAS,
  type Project,
} from "./coordinator.ts";
import type { ScreenAction, SpecialistPlugin } from "./plugins.ts";

// The path of every property, at any depth, that the model would read without a description.
function undescribed(node: unknown, path: string): string[] {
  if (Array.isArray(node))
    return node.flatMap((each) => undescribed(each, path));
  if (typeof node !== "object" || node === null) return [];
  const nested = [
    ...undescribed("items" in node ? node.items : undefined, path),
    ...undescribed("anyOf" in node ? node.anyOf : undefined, path),
  ];
  if (!("properties" in node)) return nested;
  const { properties } = node;
  if (typeof properties !== "object" || properties === null) return nested;
  return [
    ...nested,
    ...Object.entries(properties).flatMap(([name, property]) => {
      const at = `${path}.${name}`;
      const described =
        typeof property === "object" &&
        property !== null &&
        "description" in property &&
        typeof property.description === "string" &&
        property.description.trim() !== "";
      return [...(described ? [] : [at]), ...undescribed(property, at)];
    }),
  ];
}

test("every field of the coordinator's tools, a plan step's included, is described in the schema the model reads", () => {
  for (const [tool, schema] of Object.entries(INPUT_SCHEMAS))
    expect(undescribed(schema, tool)).toEqual([]);
});

test("a declined screen step cannot be reopened while no open step for that screen remains", async () => {
  const screen = {
    kind: "screen",
    plugin: "review",
    action: "sign-off",
    name: "review sign-off",
    heldBack: false,
    builder: {},
    refusal: () => undefined,
  } as unknown as ScreenAction;
  const plugin = {
    builder: { handle: "review", runs: "specialist" },
    actions: [screen],
  } as unknown as SpecialistPlugin;
  const catalog = {
    installed: (handle: string) => (handle === "review" ? plugin : undefined),
    action: (handle: string, name?: string) =>
      handle === "review" && name === "sign-off" ? screen : undefined,
  } as unknown as Catalog;
  const projectWith = (steps: readonly PlanViewStep[]) =>
    ({
      plan: async () => ({ steps }),
      workStanding: async () => ({ admitted: true }),
    }) as unknown as Project;
  const openStep: PlanViewStep = {
    id: "sign-off-2",
    title: "Get sign-off",
    plugin: "review",
    action: "sign-off",
    input: {},
    askFirst: false,
    optional: true,
    state: "not_started",
    finished: false,
    kind: "screen",
  };
  const declinedStep: PlanViewStep = {
    ...openStep,
    id: "sign-off-1",
    declined: { by: "person", at: "2026-06-01T12:00:00.000Z" },
    state: "skipped",
    finished: true,
  };
  const asked = { plugin: "review", action: "sign-off" };

  const declinedProject = projectWith([declinedStep]);
  expect(await executePause(catalog, declinedProject, asked)).toBeUndefined();
  const outcome = await execute(catalog, declinedProject, asked);
  expect(outcome.isError).toBe(true);
  expect(outcome.content).toContain("Get sign-off");

  const reopenedProject = projectWith([declinedStep, openStep]);
  expect(await executePause(catalog, reopenedProject, asked)).toEqual({
    plugin: "review",
    action: "sign-off",
    input: {},
    resume: "result",
  });
});
