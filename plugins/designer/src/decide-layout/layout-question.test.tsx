import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LayoutQuestion } from "./layout-question.tsx";

const words = {
  label: "Layout options",
  recommended: "Recommended",
  enlarge: (title: string) => `Enlarge ${title}`,
};

const options = [
  { id: "sidebar", title: "Sidebar", description: "", diagram: null },
  { id: "top-bar", title: "Top bar", description: "", diagram: null },
];

test("each option can be enlarged only when the question takes an expand", () => {
  const withExpand = renderToStaticMarkup(
    <LayoutQuestion
      words={words}
      options={options}
      selectedId={null}
      onExpand={() => {}}
    />,
  );
  const without = renderToStaticMarkup(
    <LayoutQuestion words={words} options={options} selectedId={null} />,
  );
  expect(withExpand.match(/data-slot="layout-expand"/g)).toHaveLength(2);
  expect(withExpand).toContain('aria-label="Enlarge Top bar"');
  expect(without).not.toContain('data-slot="layout-expand"');
});
