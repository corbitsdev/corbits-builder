import { useEffect, useState, type ComponentProps } from "react";
import type { ProjectDocuments } from "@corbits-builder/plugin-ui/screen";
import type { InspirationInputCard } from "../aesthetic/schema.ts";
import { pathChange, type Draft } from "./guided.ts";
import { pairings, palettes } from "./palettes-and-pairings.ts";
import type { Output } from "./schema.ts";
import DesignApplication from "./view.tsx";

type Answer = typeof Output.infer;

type StoryArgs = {
  draft?: Draft;
  inspiration?: readonly InspirationInputCard[];
  scrollTo?: string;
};

type Story = { args?: StoryArgs; tags?: string[] };

function pictureOf(from: string, to: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="640" height="400" fill="url(#g)"/><rect x="48" y="48" width="260" height="24" rx="12" fill="#ffffff" fill-opacity=".85"/><rect x="48" y="96" width="420" height="14" rx="7" fill="#ffffff" fill-opacity=".6"/><rect x="48" y="124" width="360" height="14" rx="7" fill="#ffffff" fill-opacity=".6"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const PICTURES: readonly { title: string; kind: string; picture: string }[] = [
  {
    title: "Rise bakery.png",
    kind: "material:rise",
    picture: pictureOf("#f2c48d", "#b5651d"),
  },
  {
    title: "Field notes.png",
    kind: "material:field",
    picture: pictureOf("#9db7a1", "#2f4a3a"),
  },
];

const DOCUMENTS: ProjectDocuments = {
  list: PICTURES.map(({ title, kind }, index) => ({
    kind,
    title,
    artifactId: `material-${index + 1}`,
    version: 1,
  })),
  read: (kind) =>
    Promise.resolve(PICTURES.find((item) => item.kind === kind)?.picture ?? ""),
  files: () => Promise.reject(new Error("Not used by this screen")),
  packageZip: () => Promise.reject(new Error("Not used by this screen")),
};

const INSPIRATION: readonly InspirationInputCard[] = [
  {
    id: "rise",
    source: "inspiration",
    title: "Rise bakery",
    from: "Image you shared",
    materialNames: ["Rise bakery.png"],
  },
  {
    id: "field",
    source: "inspiration",
    title: "Field notes",
    from: "Image you shared",
    materialNames: ["Field notes.png"],
  },
  {
    id: "said",
    source: "said",
    title: "Calm, not clinical",
    quote: "I want it to feel calm, not like a hospital",
  },
  {
    id: "objected",
    source: "objected",
    title: "No bright gradients",
    quote: "Please no loud gradients",
  },
];

function idAt(list: readonly { id: string }[], index: number): string {
  const found = list[index];
  if (found === undefined) throw new Error(`There is no option at ${index}`);
  return found.id;
}

const GUIDED = pathChange("guided");
const FROM_INSPIRATION = pathChange("inspiration");

const meta = {
  title: "Plugins/Designer/Choose the look steps",
  component: DesignApplicationInPane,
  parameters: { layout: "fullscreen" },
  args: {} satisfies StoryArgs,
};

export default meta;

export const QuickDesigns: Story = {};

export const AestheticSliders: Story = {
  tags: ["visual"],
  args: {
    draft: {
      ...GUIDED,
      step: "sliders",
    },
  },
};

export const InspirationScorecard: Story = {
  args: {
    draft: {
      ...GUIDED,
      step: "scorecard",
    },
    inspiration: INSPIRATION,
    scrollTo: "inspiration",
  },
  tags: ["visual"],
};

export const ColorChoices: Story = {
  args: {
    draft: {
      ...FROM_INSPIRATION,
      step: "color",
      palette: idAt(palettes, 1),
    },
  },
};

export const FontChoices: Story = {
  args: {
    draft: {
      ...FROM_INSPIRATION,
      step: "typography",
      palette: idAt(palettes, 1),
      pairing: idAt(pairings, 2),
    },
  },
  tags: ["visual"],
};

function DesignApplicationInPane({
  draft = {},
  inspiration,
  scrollTo,
}: StoryArgs) {
  const [current, setCurrent] = useState<Draft>(draft);
  const [answer, setAnswer] = useState<Answer>();
  // Section ids start with a generated prefix, so the section is found by its ending. Only the
  // pictures load later, and they sit below the section's heading, so the scroll need not wait.
  useEffect(() => {
    if (scrollTo === undefined) return;
    document
      .querySelector(`[id$="scorecard-${scrollTo}"]`)
      ?.scrollIntoView({ behavior: "auto", block: "start" });
  }, [scrollTo]);
  const setDraft: ComponentProps<typeof DesignApplication>["setDraft"] = (
    change,
  ) => {
    setCurrent((now) => {
      const patch = typeof change === "function" ? change(now) : change;
      return { ...now, ...patch };
    });
  };
  return (
    <div
      style={{
        height: "100dvh",
        overflow: "auto",
        background: "var(--wb-background)",
      }}
    >
      <DesignApplication
        prepared={{
          input: {},
          data: {
            saved: null,
            ...(inspiration === undefined ? {} : { inspiration }),
          },
          project: {},
          resources: { documents: DOCUMENTS },
        }}
        draft={current}
        setDraft={setDraft}
        submit={(value) => {
          setAnswer(value);
          return Promise.resolve(true);
        }}
        submitting={false}
        fault={undefined}
        answer={answer}
      />
    </div>
  );
}
