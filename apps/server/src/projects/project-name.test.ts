import { afterEach, expect, spyOn, test } from "bun:test";
import * as aiModule from "@corbits-builder/ai";
import type { Model } from "@corbits-builder/ai";
import { cleanName, nameProject } from "./project-name.ts";

const MODEL: Model = {
  provider: "openai-compatible",
  baseURL: "http://127.0.0.1:1",
  model: "test-model",
  key: "test-key",
};

let answer: { mockRestore(): void } | undefined;
afterEach(() => answer?.mockRestore());

test.each([
  [' "Run Club." \n', "Run Club"],
  ["C++ Tutor", "C++ Tutor"],
  ["Run Club\nStride", undefined],
  ["Here is a name that would suit your running club", undefined],
])("reads %j as the name %p", (given, name) => {
  expect(cleanName(given)).toBe(name);
});

test("a model that is missing, fails, finds no name, or never answers leaves the project unnamed", async () => {
  answer = spyOn(aiModule, "completeText").mockRejectedValue(new Error("down"));
  expect(await nameProject(async () => MODEL, "Go")).toBeUndefined();
  expect(await nameProject(async () => undefined, "Go")).toBeUndefined();
  answer.mockRestore();
  answer = spyOn(aiModule, "completeText").mockResolvedValue("New Project");
  expect(await nameProject(async () => MODEL, "hi")).toBeUndefined();
  const never = () => Promise.withResolvers<Model>().promise;
  expect(
    await nameProject(never, "Go", AbortSignal.timeout(10)),
  ).toBeUndefined();
});
