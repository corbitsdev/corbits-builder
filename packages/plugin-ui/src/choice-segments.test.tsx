import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ChoiceRows,
  ChoiceSegments,
  ChoiceSegmentsOrList,
  RadioGroup,
  arrowTarget,
  firstRowLength,
} from "./choice-segments.tsx";

const letters = [
  { id: "a", label: "A" },
  { id: "b", label: "B" },
  { id: "c", label: "C" },
];

describe("arrow keys", () => {
  test("left and right move to the option beside, wrapping at the ends", () => {
    expect(arrowTarget("ArrowRight", 2, 3)).toBe(0);
    expect(arrowTarget("ArrowLeft", 0, 3)).toBe(2);
  });

  test("in one row, up and down move to the option beside", () => {
    expect(arrowTarget("ArrowDown", 0, 3, 3)).toBe(1);
    expect(arrowTarget("ArrowUp", 0, 3, 1)).toBe(2);
  });

  // Six options laid out two to a row, as a three-column grid narrows in a pane.
  test("in a grid, up and down move by the columns laid out", () => {
    expect(arrowTarget("ArrowDown", 1, 6, 2)).toBe(3);
    expect(arrowTarget("ArrowUp", 3, 6, 2)).toBe(1);
    expect(arrowTarget("ArrowDown", 1, 6, 3)).toBe(4);
  });

  test("past the last row down wraps to the same column of the first, and back up", () => {
    expect(arrowTarget("ArrowDown", 4, 6, 3)).toBe(1);
    expect(arrowTarget("ArrowUp", 1, 6, 3)).toBe(4);
  });

  // Five options laid out three over two.
  test("up from the top wraps to the lowest option in the same column", () => {
    expect(arrowTarget("ArrowUp", 1, 5, 3)).toBe(4);
  });

  test("into a shorter row, up and down reach its nearest option", () => {
    expect(arrowTarget("ArrowDown", 2, 5, 3)).toBe(4);
    expect(arrowTarget("ArrowUp", 2, 5, 3)).toBe(4);
    expect(arrowTarget("ArrowDown", 4, 5, 3)).toBe(1);
  });

  test("a key that leads nowhere is left to the page", () => {
    expect(arrowTarget("ArrowRight", 0, 1)).toBeUndefined();
    expect(arrowTarget("ArrowDown", 0, 1, 3)).toBeUndefined();
  });

  test("other keys move nothing", () => {
    expect(arrowTarget("Enter", 0, 3)).toBeUndefined();
  });
});

test("the first row ends where an option sits lower than the first", () => {
  expect(firstRowLength([10, 10, 10, 200, 200, 200])).toBe(3);
  expect(firstRowLength([10, 10.4, 300])).toBe(2);
  expect(firstRowLength([10, 10])).toBe(2);
  expect(firstRowLength([])).toBe(0);
});

test("a choice that is none of the options checks nothing", () => {
  const html = renderToStaticMarkup(
    <RadioGroup
      label="Letters"
      options={letters}
      choice="gone"
      onChoose={() => {}}
      look={{ slot: "test-group", group: "", option: "" }}
    >
      {(option) => option.label}
    </RadioGroup>,
  );
  expect(html).not.toContain('aria-checked="true"');
  expect(html.match(/tabindex="0"/g)).toHaveLength(1);
  expect(html).toMatch(/aria-label="A"[^>]*tabindex="0"/);
});

test("each choice control checks the chosen option and gives it the tab stop", () => {
  const props = { label: "Letters", options: letters, onChoose: () => {} };
  for (const control of [
    <ChoiceSegments key="segments" {...props} choice="b" />,
    <ChoiceSegmentsOrList key="either" {...props} choice="b" />,
    <ChoiceRows key="rows" {...props} choice="b" />,
  ]) {
    const html = renderToStaticMarkup(control);
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(html).toMatch(
      /aria-label="B"[^>]*aria-checked="true"[^>]*tabindex="0"/,
    );
  }
});

test("an option is described by the ids its group names for it", () => {
  const html = renderToStaticMarkup(
    <RadioGroup
      label="Letters"
      options={letters}
      choice={null}
      onChoose={() => {}}
      look={{ slot: "test-group", group: "", option: "" }}
      description={(option) => `about-${option.id}`}
    >
      {(option) => option.label}
    </RadioGroup>,
  );
  expect(html).toContain('aria-label="C" aria-describedby="about-c"');
});

test("a radio group draws what goes beside an option outside its button", () => {
  const html = renderToStaticMarkup(
    <RadioGroup
      label="Letters"
      options={letters.slice(0, 2)}
      choice="b"
      onChoose={() => {}}
      look={{ slot: "test-group", group: "", option: "", item: "" }}
      beside={(option) => <em data-beside={option.id} />}
    >
      {(option) => option.label}
    </RadioGroup>,
  );
  expect(html).toContain('aria-label="B" aria-checked="true"');
  expect(html).toContain('</button><em data-beside="b"></em>');
});
