import type { Meta, StoryObj } from "@storybook/react-vite";
import { DocumentView } from "@corbits-builder/plugin-ui/markdown";
import { expect, fn, userEvent, within } from "storybook/test";
import { wording } from "../../../config.ts";
import { markdownFiles, PROBLEM_BRIEF } from "./document.fixtures.tsx";
import {
  DocumentPage,
  type MarginPassage,
  type PassagePlace,
} from "./document-page.tsx";
import { splitLeadingHeading } from "./reading-selection.ts";

const BRIEF_SO_FAR = PROBLEM_BRIEF.slice(
  0,
  PROBLEM_BRIEF.indexOf("size, fla") + "size, fla".length,
);

const LONG_BRIEF = `${PROBLEM_BRIEF}
## How orders come in today

${Array.from(
  { length: 4 },
  () =>
    "Most orders arrive by phone between eight and eleven, while the first bake is still in the oven. Whoever is nearest picks up, writes the order on the pad by the till, and pins the page to the board.",
).join("\n\n")}

## Questions still open

- Whether a deposit is taken at order time or at pickup
- How far ahead a cake can be ordered
`;

const COMMENTED: readonly (MarginPassage & { note: string })[] = [
  {
    id: "texts",
    quote: "Counter staff who answer the phone mid-shift",
    occurrence: 0,
    note: "Some regulars text their order to the counter. Should texts count too?",
  },
  {
    id: "allergy",
    quote: "Flag allergies and dietary needs",
    occurrence: 0,
    note: "Should the cake label show the allergy as well?",
  },
];

const SELECTED = COMMENTED.map((item) =>
  item.id === "allergy" ? { ...item, state: "selected" as const } : item,
);

// The page only places what the margin holds; the real comment cards have their own stories.
function MarginNote({ place }: { place: PassagePlace }) {
  const note =
    COMMENTED.find((item) => item.id === place.id)?.note ??
    `Not on this page: “${place.quote}”`;
  return (
    <div
      style={{
        padding: "12px 12px 14px",
        border: "1px solid var(--wb-border)",
        borderRadius: "var(--radius-lg)",
        background: "var(--wb-background)",
        fontSize: "var(--font-size-ui)",
      }}
    >
      {note}
    </div>
  );
}

function body(source: string) {
  return <DocumentView source={splitLeadingHeading(source).body} />;
}

const meta = {
  title: "Screens/Workspace/DocumentPage",
  component: DocumentPage,
  parameters: { layout: "fullscreen" },
  args: {
    title: "Problem brief",
    files: markdownFiles,
    passages: COMMENTED,
    margin: (place) => <MarginNote place={place} />,
    children: body(PROBLEM_BRIEF),
  },
  decorators: [
    (Story) => (
      <div
        style={{ display: "flex", flexDirection: "column", height: "100vh" }}
      >
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof DocumentPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Filed: Story = {};

/* Approved, the note takes Share's place; the contents arrow keeps its place at the row's start. */
export const Approved: Story = {
  args: {
    files: [
      {
        id: "approved",
        label: wording.documentApproval.approvedLabel(
          1,
          "2026-12-16T09:30:00Z",
        ),
        text: wording.documentApproval.approved(1),
        note: true,
      },
      ...markdownFiles.filter(({ id }) => id === "download"),
    ],
  },
};

export const PassageSelected: Story = { args: { passages: SELECTED } };

export const PassageNotOnPage: Story = {
  args: {
    passages: [
      ...COMMENTED.slice(0, 1),
      {
        id: "rewritten",
        quote:
          "Small bakeries take cake orders by phone and lose some of them.",
        occurrence: 0,
      },
    ],
  },
};

export const Writing: Story = {
  args: { writing: "live", passages: [], children: body(BRIEF_SO_FAR) },
};

export const WritingStopped: Story = {
  args: {
    writing: "stopped",
    onResume: fn(),
    passages: [],
    children: body(BRIEF_SO_FAR),
  },
};

export const LongScrolled: Story = {
  args: { children: body(LONG_BRIEF) },
  play: ({ canvasElement }) => {
    canvasElement
      .querySelector<HTMLElement>('[data-slot="document-page"]')
      ?.scrollTo({ top: 700 });
  },
};

export const ContentsFolded: Story = {
  play: async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole("button", {
      name: wording.documentViewer.contentsToggle,
    });
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  },
};

export const NoSections: Story = {
  args: {
    title: "Interview notes",
    passages: [],
    children: body(
      "Three bakeries, interviewed on a Saturday morning. All three take orders by phone, and two write them on paper.",
    ),
  },
};

export const Narrow: Story = {
  decorators: [
    (Story) => (
      <div style={{ width: 760, height: "100vh", display: "flex" }}>
        <Story />
      </div>
    ),
  ],
};

/* Too narrow for the contents beside the page, the arrow beside Download opens them as a menu. */
export const NarrowContentsMenu: Story = {
  ...Narrow,
  play: async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole("button", {
      name: wording.documentViewer.contentsToggle,
    });
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(
      await within(canvasElement.ownerDocument.body).findByRole("menu"),
    ).toBeVisible();
  },
};

export const Dark: Story = { globals: { mode: "dark" } };
