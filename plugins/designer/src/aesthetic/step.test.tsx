import { expect, test } from "bun:test";
import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { startingValue, type Axis, type Position } from "./schema.ts";
import { AestheticSlider } from "./slider.tsx";
import { AestheticStep } from "./step.tsx";

const captions = ["first", "second", "third", "fourth"] as const;

const axes: Axis<"warm" | "bold">[] = [
  { id: "warm", label: "warm", left: "l", right: "r", captions, start: 1 },
  { id: "bold", label: "bold", left: "l", right: "r", captions, start: 3 },
];

function sliders(node: ReactNode): ((position: Position) => void)[] {
  return Children.toArray(node).flatMap((child) => {
    if (
      !isValidElement<{
        children?: ReactNode;
        onMove?: (position: Position) => void;
      }>(child)
    ) {
      return [];
    }
    if (child.type === AestheticSlider && child.props.onMove) {
      return [child.props.onMove];
    }
    return sliders(child.props.children);
  });
}

test("a move hands back every axis, not only the one moved", () => {
  const changes: Record<string, Position>[] = [];
  const step = AestheticStep({
    title: "title",
    suggestion: "suggestion",
    axes,
    value: startingValue(axes),
    onChange: (value) => changes.push(value),
  });
  sliders(step)[1]!(4);
  expect(changes).toEqual([{ warm: 1, bold: 4 }]);
});

test("each slider shows the stop the value holds for its axis", () => {
  const markup = renderToStaticMarkup(
    <AestheticStep
      title="title"
      suggestion="suggestion"
      axes={axes}
      value={{ warm: 2, bold: 4 }}
    />,
  );
  expect(markup).toContain(`aria-valuetext="${captions[1]}"`);
  expect(markup).toContain(`aria-valuetext="${captions[3]}"`);
});
