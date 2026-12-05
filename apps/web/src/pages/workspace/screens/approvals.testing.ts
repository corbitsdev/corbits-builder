import type { ProjectValues } from "@corbits-builder/plugin";
import type { ApprovalPackageBundle } from "@corbits-builder/schemas/artifact";
import approvals from "@plugins/stakeholder-approvals/package.json";
import {
  ROUNDS_VALUE,
  roundsToJson,
  WORKSPACE_REVIEWERS_SETTING,
  type Round,
  type RoundReviewer,
} from "@plugins/stakeholder-approvals/src/rounds.ts";
import signOffDefinition from "@plugins/stakeholder-approvals/src/sign-off/definition.ts";
import SignOffView from "@plugins/stakeholder-approvals/src/sign-off/view.tsx";
import { storyScreen, storySupplies } from "./screen-story.tsx";

export const signOffScreen = storyScreen(
  "@corbits-builder/stakeholder-approvals sign-off",
  approvals.builder.actions["sign-off"],
  { screen: signOffDefinition, view: SignOffView, data: undefined },
);

export const BRIAN = {
  id: "ws-rev-brian-fox",
  name: "Brian Fox",
  persona: "Technical CTO",
};

export const PRIYA = {
  id: "ws-rev-priya-nair",
  name: "Priya Nair",
  persona: "Budget approver",
};

// The round the sign-off step started, with neither reviewer heard from yet.
export const ROUND: Round = {
  id: "round-1",
  packageVersion: 1,
  status: "open",
  createdAt: "2026-11-17T09:00:00.000Z",
  reviewers: [
    {
      id: "reviewer-brian",
      name: BRIAN.name,
      persona: BRIAN.persona,
    },
    {
      id: "reviewer-priya",
      name: PRIYA.name,
      persona: PRIYA.persona,
    },
  ],
};

export const WORKSPACE_SETTINGS: Readonly<Record<string, unknown>> = {
  [WORKSPACE_REVIEWERS_SETTING]: [BRIAN, PRIYA],
};

export function projectWithRounds(rounds: readonly Round[]): ProjectValues {
  return { [ROUNDS_VALUE]: roundsToJson(rounds) };
}

const THEME = {
  colors: {
    primary: "#1e293b",
    secondary: "#334155",
    accent: "#e98428",
    background: "#ffffff",
    text: "#0f172a",
    muted: "#64748b",
  },
  fonts: { heading: "Inter", body: "Inter" },
};

function packageFor(
  audience: string,
  slides: readonly Record<string, unknown>[],
): ApprovalPackageBundle {
  return {
    manifest: {
      audience,
      decisionNeeded: "Approve the first release",
      tone: "Plain and direct",
      length: "2 slides",
      sources: [
        {
          artifactId: "artifact-plan",
          kind: "build_plan",
          title: "Build plan",
          version: 2,
          sha256: "b".repeat(64),
        },
      ],
    },
    deck: { theme: THEME, slides },
    pptxBase64: "UEs=",
    pdfBase64: "JVBERg==",
  };
}

// The package tailored to Brian, shared by the round fixtures that file it at different versions.
const BRIAN_PACKAGE = packageFor("Brian Fox, Technical CTO", [
  {
    layout: "title",
    title: "Bakery orders",
    subtitle: "Architecture and delivery risk",
  },
  {
    layout: "content",
    title: "How it is built",
    body: [
      {
        type: "list",
        ordered: false,
        items: [
          "One web app and one Postgres database",
          "Card deposits through the payment provider; no card data stored",
          "Two weeks to a first release",
        ],
      },
    ],
  },
]);

const PACKAGES: Record<number, ApprovalPackageBundle> = {
  1: packageFor("Leadership", [
    {
      layout: "title",
      title: "Bakery orders",
      subtitle: "Sign-off for the first release",
    },
    { layout: "section", title: "What we are asking you to approve" },
  ]),
  2: BRIAN_PACKAGE,
};

// Packages tailored to each reviewer before the round opened, Brian's first and Priya's newest.
const TAILORED: Record<number, ApprovalPackageBundle> = {
  1: BRIAN_PACKAGE,
  2: packageFor("Priya Nair, Budget approver", [
    {
      layout: "title",
      title: "Bakery orders",
      subtitle: "Cost and budget",
    },
  ]),
};

export const SIGN_OFF_SUPPLIES = Object.assign({}, storySupplies, {
  documents: Object.assign({}, storySupplies.documents, {
    list: [
      {
        kind: "approval_package",
        title: "Approval package",
        artifactId: "artifact-package",
        version: 2,
      },
    ],
    read: (_kind: string, version: number) =>
      Promise.resolve(JSON.stringify(PACKAGES[version])),
  }),
});

// The round opened at Priya's package 2, after Brian's package 1 was filed.
export const TAILORED_SUPPLIES = Object.assign({}, SIGN_OFF_SUPPLIES, {
  documents: Object.assign({}, SIGN_OFF_SUPPLIES.documents, {
    read: (_kind: string, version: number) =>
      Promise.resolve(JSON.stringify(TAILORED[version])),
  }),
});

export const TAILORED_ROUND: Round = { ...ROUND, packageVersion: 2 };

// The plan reaches sign-off before any package is filed: the screen offers the saved reviewers.
export const FIRST_SUPPLIES = Object.assign({}, SIGN_OFF_SUPPLIES, {
  documents: Object.assign({}, SIGN_OFF_SUPPLIES.documents, { list: [] }),
});

export const BRIAN_APPROVED = {
  reviewerId: "reviewer-brian",
  name: BRIAN.name,
  persona: BRIAN.persona,
  choice: "approve",
};

export const PRIYA_FEEDBACK = {
  reviewerId: "reviewer-priya",
  name: PRIYA.name,
  persona: PRIYA.persona,
  choice: "feedback",
  notes: "Say where the Saturday staffing numbers come from.",
};

export const BRIAN_NOTES = "Show how a deposit is refunded.";

const BRIAN_RECORDED: RoundReviewer = {
  id: "reviewer-brian",
  name: BRIAN.name,
  persona: BRIAN.persona,
  decision: {
    outcome: "request_changes",
    note: BRIAN_NOTES,
    decidedAt: "2026-11-18T09:00:00.000Z",
  },
};

const PRIYA_UNDECIDED: RoundReviewer = {
  id: "reviewer-priya",
  name: PRIYA.name,
  persona: PRIYA.persona,
};

// The card opens again on a round where Brian is recorded as wanting changes and Priya is not.
export const RECORDED_ROUND: Round = {
  ...ROUND,
  reviewers: [BRIAN_RECORDED, PRIYA_UNDECIDED],
};

// A round sent to Brian alone, so the card asks whether he approved.
export const ONE_ROUND: Round = {
  ...ROUND,
  reviewers: ROUND.reviewers.slice(0, 1),
};

// Every reviewer already recorded, so card B stays ready to send.
export const DECIDED_ROUND: Round = {
  ...ROUND,
  reviewers: [
    BRIAN_RECORDED,
    {
      ...PRIYA_UNDECIDED,
      decision: {
        outcome: "approve",
        decidedAt: "2026-11-18T09:05:00.000Z",
      },
    },
  ],
};

// A reviewer whose name and role are longer than the row's name column holds.
export const LONG_NAME = "Maximiliana Oyelaran-Featherstonehaugh";
export const LONG_ROUND: Round = {
  ...ROUND,
  reviewers: [
    {
      id: "reviewer-long",
      name: LONG_NAME,
      persona: "Head of regional finance and procurement operations",
    },
    PRIYA_UNDECIDED,
  ],
};

// Brian's round with a three-slide package, so the viewer has a first, a middle and a last slide.
export const THREE_SLIDE_SUPPLIES = Object.assign({}, SIGN_OFF_SUPPLIES, {
  documents: Object.assign({}, SIGN_OFF_SUPPLIES.documents, {
    read: () =>
      Promise.resolve(
        JSON.stringify(
          packageFor("Brian Fox, Technical CTO", [
            {
              layout: "title",
              title: "Bakery orders",
              subtitle: "Architecture and delivery risk",
            },
            { layout: "section", title: "How it is built" },
            {
              layout: "content",
              title: "What could slip",
              body: [
                {
                  type: "list",
                  ordered: false,
                  items: [
                    "The payment provider's review takes a week",
                    "Saturday staffing is not settled",
                  ],
                },
              ],
            },
          ]),
        ),
      ),
  }),
});

// Brian's round with a 24-slide package, more than the tray shows at once.
export const MANY_SLIDE_SUPPLIES = Object.assign({}, SIGN_OFF_SUPPLIES, {
  documents: Object.assign({}, SIGN_OFF_SUPPLIES.documents, {
    read: () =>
      Promise.resolve(
        JSON.stringify(
          packageFor(
            "Brian Fox, Technical CTO",
            Array.from({ length: 24 }, (_, index) => ({
              layout: "section",
              title: `Part ${String(index + 1)}`,
            })),
          ),
        ),
      ),
  }),
});
