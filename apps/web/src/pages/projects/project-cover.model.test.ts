import { describe, expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { ProjectArtifact } from "../../api/types.ts";
import { keys } from "../../queries/keys.ts";
import { coverOf, projectCoverQuery } from "./project-cover.model.ts";

const filed = (
  kind: string,
  title: string,
  day: number,
  page?: string,
): ProjectArtifact => ({
  artifactId: title,
  kind,
  title,
  version: 1,
  sha256: "0".repeat(64),
  filedAt: `2026-12-${String(day).padStart(2, "0")}T09:00:00.000Z`,
  ...(page === undefined ? {} : { files: { url: page, download: page } }),
});

const brief = filed("problem_brief", "Problem brief", 3);
const plan = filed("build_plan", "Build plan", 5);
const mockup = (page: string) => ({
  kind: "mockup",
  files: { url: page, download: page },
});

describe("what a project's cover shows", () => {
  test.each([
    [
      "the chosen design, over concepts and newer documents",
      [
        filed("design_option", "Concept", 1, "/concept"),
        filed("design", "Design", 2, "/design"),
        plan,
      ],
      mockup("/design"),
    ],
    [
      "a concept while no design is chosen",
      [filed("design_option", "Concept", 1, "/concept"), plan],
      mockup("/concept"),
    ],
    [
      "the document filed last, wherever it is listed",
      [brief, plan, filed("research", "Research", 4)],
      { kind: "document", title: "Build plan" },
    ],
    [
      "a document over newer attachments, code and designs without files",
      [
        brief,
        filed("material", "menu.pdf", 6),
        filed("app", "App", 7, "/app"),
        filed("design", "Design", 8),
        filed("design_option", "Concept", 9),
      ],
      { kind: "document", title: "Problem brief" },
    ],
    [
      "nothing when only attachments are filed",
      [filed("material", "menu.pdf", 6)],
      { kind: "nothing" },
    ],
  ])("%s", (_name, artifacts, cover) => {
    expect(coverOf(artifacts)).toEqual(cover as ReturnType<typeof coverOf>);
  });
});

test("a cover shows a document filed once the project's artifacts are read again", async () => {
  const queryClient = new QueryClient();
  let artifacts: ProjectArtifact[] = [];
  const cover = new QueryObserver(queryClient, {
    ...projectCoverQuery("shop"),
    queryFn: () => Promise.resolve({ artifacts, inFlight: [], failed: [] }),
  });
  const stop = cover.subscribe(() => {});
  await cover.refetch();
  expect(cover.getCurrentResult().data).toEqual({ kind: "nothing" });

  artifacts = [brief];
  await queryClient.invalidateQueries({ queryKey: keys.artifacts.of("shop") });
  expect(cover.getCurrentResult().data).toEqual({
    kind: "document",
    title: "Problem brief",
  });
  stop();
});
