import { expect, test } from "bun:test";
import { validateWorkflowInput } from "@corbits-builder/plugin";
import manifest from "../../package.json";
import { conceptsAbout, looksSkill } from "../default-looks.ts";
import { designThemeDocs } from "../skills.ts";
import mockup from "./definition.ts";

const { looks } = manifest.builder.design;

test("a mockup call makes one look: two concepts are refused, one starts", () => {
  const call = (count: number) =>
    validateWorkflowInput("designer mockup", mockup, {
      instruction:
        "Design the screens of a bookkeeping app for small cafés: the day's takings and the supplier bills.",
      lookIdeas: "The person left the look to the designer.",
      concepts: looks
        .slice(0, count)
        .map(({ label, direction }) => ({ label, direction })),
    });
  expect(call(1).ok).toBe(true);
  const two = call(2);
  if (two.ok) throw new Error("two concepts started");
  expect(two.refusal.wrong.map(({ field }) => field)).toEqual(["concepts"]);
});

test("a designer that declares no looks lists none", () => {
  expect(conceptsAbout([])).not.toContain("createTheme");
});

test("the looks skill gives each theme what it is for", () => {
  const skill = looksSkill(manifest.builder.design, designThemeDocs());
  for (const { label } of looks) expect(skill).toContain(`### ${label} theme`);
  expect(skill).toContain("teal `#0f6b5c`");
});

// A theme without concrete layout rules comes out as a wireframe, so each one lays them down.
test("every theme lays down its foundations", () => {
  for (const [id, doc] of Object.entries(designThemeDocs()))
    for (const section of [
      "## Palette and roles",
      "## Type scale",
      "## Spacing and density",
      "## Layout",
      "## Components",
      "## Do and do not",
    ])
      expect(doc, `${id} ${section}`).toContain(section);
});
