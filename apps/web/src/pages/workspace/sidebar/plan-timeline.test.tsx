import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PlanTimeline } from "./plan-timeline.tsx";
import { stopped } from "./plan-timeline.stories.tsx";

const drawn = (waitsOn: string | null) =>
  renderToStaticMarkup(
    <PlanTimeline
      plan={stopped}
      selected={null}
      waitsOn={waitsOn}
      onOpenStep={() => {}}
    />,
  );

test("a stopped step waits on the person only while what it made waits in the prompt box", () => {
  expect(drawn(null)).toContain('data-state="failed"');
  expect(drawn(null)).not.toContain("data-opens");
  expect(drawn("design")).toContain('data-state="needs_you"');
  expect(drawn("design")).toContain("data-opens");
});
