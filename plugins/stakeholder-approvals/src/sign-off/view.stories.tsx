import type { ProjectDocuments } from "@corbits-builder/plugin-ui/screen";
import { zip } from "@corbits/zip";
import { useState, type ComponentProps, type CSSProperties } from "react";
import { PACKAGE_KIND } from "../resources.tsx";
import type {
  ReviewerInput,
  Round,
  RoundReviewer,
  WorkspaceReviewer,
} from "../rounds.ts";
import type { SignOffAnswer } from "./skip.tsx";
import { SignOffScreen } from "./view.tsx";

type StoryArgs = {
  /** Reviewers saved in the workspace. */
  saved: readonly WorkspaceReviewer[];
  /** Reviewers the person already named in chat. */
  named?: ReviewerInput[];
  /** The people an open round asks; without any, the screen asks who should approve. */
  asked: readonly RoundReviewer[];
  /** How the filed package reads, or that none is filed yet. */
  filed: "none" | "read" | "unreadable" | "reading";
  fault?: string;
  submitting?: boolean;
};

type Story = { args?: Partial<StoryArgs> };

const SAVED: readonly WorkspaceReviewer[] = [
  {
    id: "reviewer-1",
    name: "Maya Chen",
    persona: "Chief Technology Officer",
    email: "maya@northwind.example",
  },
  { id: "reviewer-2", name: "Jonas Weber", persona: "Legal" },
  {
    id: "reviewer-3",
    name: "Priya Raman",
    persona: "Finance",
    email: "priya@northwind.example",
  },
];

const ASKED: readonly RoundReviewer[] = SAVED.map(({ id, name, persona }) => ({
  id,
  name,
  persona,
}));

const LONG_NAMES: readonly RoundReviewer[] = [
  {
    id: "reviewer-long",
    name: "Alexandria Montgomery-Featherstonehaugh",
    persona: "Vice President of Regulatory Affairs and Customer Trust",
  },
  ...ASKED.slice(1),
];

const DECK = `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; display: grid; place-content: center; height: 100vh; gap: 12px;
    background: #fff; color: #222; font: 400 2.4vw system-ui; }
  h1 { margin: 0; font-size: 5vw; }
  p { margin: 0; color: #666; }
</style><h1>Shift scheduling for clinics</h1><p>What we are asking you to approve</p>`;

const READERS: Record<StoryArgs["filed"], ProjectDocuments["packageZip"]> = {
  none: packageZip,
  read: packageZip,
  unreadable: () => Promise.reject(new Error("unreadable")),
  reading: () => Promise.withResolvers<File>().promise,
};

const meta = {
  title: "Plugins/Stakeholder approvals/Sign-off",
  component: SignOffInPane,
  parameters: { layout: "fullscreen" },
  args: { saved: SAVED, asked: [], filed: "none" } satisfies StoryArgs,
};

export default meta;

export const PickReviewers: Story = {};

export const PickNamedReviewers: Story = {
  args: {
    named: [{ name: "Maya Chen", persona: "Chief Technology Officer" }],
  },
};

export const PickWithNobodySaved: Story = { args: { saved: [] } };

export const PickWithPackageFiled: Story = { args: { filed: "read" } };

export const PickWithPackageUnreadable: Story = {
  args: { filed: "unreadable" },
};

export const PickReading: Story = { args: { filed: "reading" } };

export const Responses: Story = { args: { asked: ASKED, filed: "read" } };

export const ResponsesForOneReviewer: Story = {
  args: { asked: ASKED.slice(0, 1), filed: "read" },
};

export const ResponsesRecorded: Story = {
  args: {
    filed: "read",
    asked: ASKED.map((reviewer, index) => ({
      ...reviewer,
      decision:
        index === 1
          ? {
              outcome: "request_changes",
              note: "Name the data processor in the privacy section.",
              decidedAt: "2026-12-15T09:00:00.000Z",
            }
          : { outcome: "approve", decidedAt: "2026-12-15T09:00:00.000Z" },
    })),
  },
};

export const ResponsesWithLongNames: Story = {
  args: { asked: LONG_NAMES, filed: "read" },
};

export const ResponsesNotSaved: Story = {
  args: {
    asked: ASKED,
    filed: "read",
    fault: "The answer could not be saved. Try again.",
  },
};

export const ResponsesSending: Story = {
  args: { asked: ASKED, filed: "read", submitting: true },
};

export const ResponsesReading: Story = {
  args: { asked: ASKED, filed: "reading" },
};

async function packageZip(): Promise<File> {
  const bytes = await zip([
    {
      path: "manifest.json",
      data: JSON.stringify({
        audience: "Maya Chen (Chief Technology Officer)",
        decisionNeeded: "Approve the first release",
      }),
    },
    { path: "index.html", data: DECK },
  ]);
  return new File([bytes], "approval-package.zip", {
    type: "application/zip",
  });
}

function documentsFor(filed: StoryArgs["filed"]): ProjectDocuments {
  const reader = READERS[filed];
  return {
    list:
      filed === "none"
        ? []
        : [
            {
              kind: PACKAGE_KIND,
              title: "Approval package",
              artifactId: "artifact-1",
              version: 1,
            },
          ],
    read: async () => "",
    files: async () => ({
      url: `data:text/html;charset=utf-8,${encodeURIComponent(DECK)}`,
      download: "data:,",
    }),
    // A loader of its own, so no story reads what another one cached.
    packageZip: (version, options) => reader(version, options),
  };
}

function roundsFor(asked: readonly RoundReviewer[]): Round[] {
  if (asked.length === 0) return [];
  return [
    {
      id: "round-1",
      packageVersion: 1,
      status: "open",
      createdAt: "2026-12-14T09:00:00.000Z",
      reviewers: [...asked],
    },
  ];
}

// The prompt box's tray, where the screen stands: it scrolls, and the screen fills it. The tray lies
// half a step off the white, so a highlight in it is the fill, as the prompt box sets it.
function SignOffInPane({
  saved,
  named,
  asked,
  filed,
  fault,
  submitting = false,
}: StoryArgs) {
  const [documents] = useState(() => documentsFor(filed));
  const [answer, setAnswer] = useState<SignOffAnswer>();
  const props: ComponentProps<typeof SignOffScreen> = {
    prepared: {
      input: {},
      data: {
        reviewers: named,
        rounds: roundsFor(asked),
        workspaceReviewers: [...saved],
      },
      project: {},
      resources: { documents },
    },
    draft: {},
    setDraft: () => undefined,
    submit: (value) => {
      setAnswer(value);
      return Promise.resolve(true);
    },
    submitting,
    fault,
    answer,
    act: () => Promise.resolve(true),
  };
  return (
    <div
      style={
        {
          height: "100dvh",
          overflow: "auto",
          background: "var(--surface-half-step)",
          "--surface-highlight": "var(--surface-fill)",
        } as CSSProperties
      }
    >
      <SignOffScreen {...props} />
    </div>
  );
}
