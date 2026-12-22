import { expect, test } from "bun:test";
import { AppBundle } from "@corbits-builder/schemas/artifact";
import type { ProjectExport } from "@corbits-builder/schemas/project";
import { listedDirectory, readDirectory } from "./repository.ts";

test("a clone of a folder project brings its documents, and only its code as the app", async () => {
  const project: ProjectExport = {
    format: "corbits-builder.project",
    version: 1,
    title: "Habit tracker",
    documents: [
      {
        kind: "problem_brief",
        title: "Brief",
        content: "brief",
        approved: true,
      },
    ],
  };
  const clone = {
    "main.go": "package main\n",
    "builder-documents/project.json": JSON.stringify(project),
    "builder-documents/planning/problem_brief.md": "brief",
    "node_modules/left-pad/index.js": "",
  };
  const picked = listedDirectory(
    Object.entries(clone).map(([path, text]) => {
      const file = new File([text], path);
      return {
        name: path,
        size: file.size,
        webkitRelativePath: `clone/${path}`,
        arrayBuffer: () => file.arrayBuffer(),
      };
    }),
  );
  if (picked === undefined) throw new Error("expected a folder");
  const { file, report } = await readDirectory(picked, new Set());
  expect(report.title).toBe("Habit tracker");
  expect(report.found).toEqual({
    problem_brief: "builder-documents/project.json",
    app: ".",
  });
  const app = file.documents.find(({ kind }) => kind === "app");
  expect(
    Object.keys(AppBundle.assert(JSON.parse(app?.content ?? "")).files),
  ).toEqual(["main.go"]);
});
