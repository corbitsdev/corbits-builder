import type { ComponentType } from "react";
import { EvenGrid } from "./01-even-grid.tsx";
import { OneSheet } from "./02-one-sheet.tsx";
import { Segmented } from "./03-segmented.tsx";
import { Bento } from "./04-bento.tsx";
import { Family } from "./05-family.tsx";
import { Filmstrip } from "./06-filmstrip.tsx";
import { Board } from "./07-board.tsx";
import { Stacks } from "./08-stacks.tsx";
import { Matrix } from "./09-matrix.tsx";
import { OneAtATime } from "./10-one-at-a-time.tsx";
import { ListAndPreview } from "./11-list-and-preview.tsx";
import { Environment } from "./12-environment.tsx";
import type { DataSet } from "./products.tsx";
import { useReview, type Review } from "./room.tsx";

type Args = {
  /** A: web. B: iPhone and watch. C: five form factors. D: kiosk and car. */
  data: DataSet;
  shell: boolean;
};

const meta = {
  title: "Plugins/Designer/Review layouts",
  component: Reviewing,
  parameters: { layout: "fullscreen" },
  args: { data: "B", shell: false } satisfies Args,
  argTypes: {
    data: { control: "inline-radio", options: ["A", "B", "C", "D"] },
    shell: { control: "boolean" },
  },
};

export default meta;

type Layout = ComponentType<{ review: Review }>;

function Reviewing({ data, shell, layout: Layout }: Args & { layout: Layout }) {
  return <Layout review={useReview(data, shell)} />;
}

const story = (name: string, layout: Layout) => ({
  name,
  // The page holds its own choices once open, so a change in the controls starts it again.
  render: (args: Args) => (
    <Reviewing
      key={`${args.data}${String(args.shell)}`}
      {...args}
      layout={layout}
    />
  ),
});

export const L01EvenGrid = story("01 Even grid", EvenGrid);
export const L02OneSheet = story("02 One sheet", OneSheet);
export const L03Segmented = story("03 Segmented", Segmented);
export const L04Bento = story("04 Bento", Bento);
export const L05Family = story("05 Family shot", Family);
export const L06Filmstrip = story("06 Filmstrip", Filmstrip);
export const L07Board = story("07 Board", Board);
export const L08Stacks = story("08 Stacks", Stacks);
export const L09Matrix = story("09 Matrix", Matrix);
export const L10OneAtATime = story("10 One at a time", OneAtATime);
export const L11ListAndPreview = story("11 List and preview", ListAndPreview);
export const L12Environment = story("12 In its environment", Environment);
