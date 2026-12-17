import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { type } from "arktype";
import lookDefinition, { text } from "./definition.ts";
import { Output } from "./schema.ts";
import DesignApplication from "./view.tsx";

const settle = lookDefinition.settlesOnMaterials;
const chose = lookDefinition.describe.says?.chose;

function renderSettled(answer: typeof Output.infer) {
  return renderToStaticMarkup(
    <DesignApplication
      prepared={{
        input: {},
        data: { saved: null },
        project: {},
        resources: {},
      }}
      draft={{}}
      setDraft={() => {}}
      submit={async () => true}
      submitting={false}
      answer={answer}
      fault={undefined}
    />,
  );
}

test("files attached to the Look keep their names beside the words the model reads", () => {
  const withWords = settle?.({
    names: ["inputs/Comic-Book-Clouds.png"],
    message: "Make it feel like this",
  });
  expect(withWords).toEqual({
    path: "inspiration",
    ideas: "Make it feel like this",
    materials: ["Comic-Book-Clouds.png"],
  });
  expect(Output(withWords)).not.toBeInstanceOf(type.errors);
  // Only an inspiration answer comes from attached files.
  expect(
    Output({ path: "quick", design: "quiet", materials: ["a.png"] }),
  ).toBeInstanceOf(type.errors);
});

test("a settled Look shows its attached files and the person's words, not the line naming them", () => {
  const html = renderSettled({
    path: "inspiration",
    ideas: "Make it feel like this",
    materials: ["Comic-Book-Clouds.png"],
  });
  expect(html).toContain("Comic-Book-Clouds.png");
  expect(html).toContain("Make it feel like this");
  expect(html).toContain(text.added);
  const bare = renderSettled({
    path: "inspiration",
    ideas: "Shared inspiration files: inputs/Comic-Book-Clouds.png",
    materials: ["Comic-Book-Clouds.png"],
  });
  expect(bare).toContain("Comic-Book-Clouds.png");
  expect(bare).not.toContain("Shared inspiration files");
});

test("the host's one-line summary is kept for a bare pick and left to the view otherwise", () => {
  expect(chose?.({ path: "quick", design: "quiet" })).toBe("Quiet");
  expect(
    chose?.({
      path: "inspiration",
      ideas: "Bold outlines",
      materials: ["Look-Inspiration.png"],
    }),
  ).toBeUndefined();
});
