import { expect, test } from "bun:test";
import { defineSurface } from "@corbits-builder/plugin";
import { type } from "arktype";
import { renderToStaticMarkup } from "react-dom/server";
import { screenHost, type HostSupplies } from "./screen-question.tsx";

test("a screen left open before its rules changed still opens", () => {
  const screen = defineSurface({
    slot: "stage",
    reply: "Choose a look.",
    input: type({ title: "string" }),
    output: type({ path: "string" }),
    prepare: () => ({}),
    validate: () => [{ field: "title", problem: "needs a picture too" }],
    sees: { opened: () => "The scorecard", answered: () => undefined },
    describe: {
      summary: "",
      when: "",
      unless: "",
      fields: { title: { about: "" } },
    },
  });
  const view = () => "The scorecard";
  const Host = screenHost("look", {}, { screen, view }, "designer", {
    promptBox: null,
  });
  const page = renderToStaticMarkup(
    <Host
      questionId="q"
      input={{ title: "Yellow buttons" }}
      output={undefined}
      projectValues={{ read: async () => ({}) }}
      disabled={false}
      onAnswer={async () => true}
      host={{ credentials: {}, reply: { drafted: false } } as HostSupplies}
    />,
  );
  expect(page).toContain("The scorecard");
});
