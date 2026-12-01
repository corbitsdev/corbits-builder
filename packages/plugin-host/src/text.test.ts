import { expect, test } from "bun:test";
import type { ValueDeclaration } from "@corbits-builder/plugin";
import {
  assignedValuesText,
  missingTexts,
  PRIVATE_VALUE,
  projectValuesText,
  stepAdvice,
} from "./text.ts";

const declared: ValueDeclaration = {
  about: "Reference material.",
  type: "json",
};
const values = new Map([["project.reference", declared]]);
const read = (value: unknown) => ({ "project.reference": value });

test("assignments explain links and files while discover displays their names without truncation", () => {
  const link = `https://example.com/${"a".repeat(220)}`;
  for (const { value, assigned, shown } of [
    { value: null, assigned: "Not set.", shown: "Not set." },
    {
      value: { link },
      assigned: `Value: ${link}\n  This is a link the person gave; what it points to is the value.`,
      shown: `Now: ${link}`,
    },
    {
      value: { file: "artifact", name: "Notes.pdf" },
      assigned:
        'Value: Notes.pdf, a file the person attached.\n  Read it with read_artifact({ artifactId: "artifact" }).',
      shown: "Now: Notes.pdf",
    },
    {
      value: { file: "artifact" },
      assigned:
        'Value: artifact, a file the person attached.\n  Read it with read_artifact({ artifactId: "artifact" }).',
      shown: "Now: artifact",
    },
  ]) {
    expect(assignedValuesText(values, read(value))).toEndWith(
      `- project.reference: Reference material. ${assigned}`,
    );
    expect(projectValuesText(values, read(value))).toEndWith(
      `  project.reference: Reference material. ${shown}`,
    );
  }
});

test("discover truncates JSON at 200 characters while assignments keep the whole value", () => {
  for (const length of [198, 199]) {
    const value = "a".repeat(length);
    const json = JSON.stringify(value);
    expect(assignedValuesText(values, read(value))).toEndWith(`Value: ${json}`);
    if (length === 198)
      expect(projectValuesText(values, read(value))).toEndWith(`Now: ${json}`);
    else
      expect(projectValuesText(values, read(value))).toEndWith(
        `Now: ${json.slice(0, 200)}… (shortened from 201 characters; the actions that read it get all of it)`,
      );
  }
});

test("private values are masked before formatting links, files or JSON; unset values stay unset", () => {
  const privateValues = new Map([
    ["project.reference", { ...declared, private: true as const }],
  ]);
  for (const value of [
    "private text",
    { link: "https://example.com/private" },
    { file: "private-artifact" },
  ]) {
    expect(assignedValuesText(privateValues, read(value))).toEndWith(
      `Reference material. ${PRIVATE_VALUE}`,
    );
    expect(projectValuesText(privateValues, read(value))).toEndWith(
      `Reference material. Now: ${PRIVATE_VALUE}`,
    );
  }
  expect(assignedValuesText(privateValues, read(null))).toEndWith(
    "Reference material. Not set.",
  );
  expect(projectValuesText(privateValues, read(null))).toEndWith(
    "Reference material. Not set.",
  );
});

test("missing requirements and plan advice list each maker once in discovery order", () => {
  const makers = () => ["writer write", "analyst analyse", "writer write"];
  const factText = () => "the requirements are filed";
  const missing =
    "the requirements are filed (writer write or analyst analyse makes this true)";
  expect(missingTexts([["filed:requirements"]], makers, factText)).toEqual([
    missing,
  ]);
  expect(
    stepAdvice(
      [{ step: "Build", goAhead: [], advice: ["filed:requirements"] }],
      makers,
      factText,
    ),
  ).toBe(
    `The plan step "Build" suggests doing this first: ${missing}. The plan orders the work so each step builds on what the one before made; this started without it.`,
  );
  expect(missingTexts([["filed:requirements"]], () => [], factText)).toEqual([
    "the requirements are filed",
  ]);
});
