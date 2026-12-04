import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ComponentProps } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import approvalSettings from "@plugins/stakeholder-approvals/src/settings.ts";
import SignOffView from "@plugins/stakeholder-approvals/src/sign-off/view.tsx";
import { PluginSettingsView } from "../../settings/plugin-settings.view.tsx";
import {
  BRIAN,
  BRIAN_APPROVED,
  BRIAN_NOTES,
  DECIDED_SUPPLIES,
  FIRST_SUPPLIES,
  ONE_SUPPLIES,
  PRIYA,
  PRIYA_FEEDBACK,
  PICK_SUPPLIES,
  RECORDED_SUPPLIES,
  SIGN_OFF_SUPPLIES,
  TAILORED_SUPPLIES,
  signOffScreen,
} from "./approvals.testing.ts";
import { ScreenStory } from "./screen-story.tsx";

const REVIEWERS_FIELD = approvalSettings.fields.reviewers;

// The sign-off view is drawn on its own where a story reads what it submits.
const recordedSubmit = fn<ComponentProps<typeof SignOffView>["submit"]>(() =>
  Promise.resolve(),
);

// The package each download asks the hub for.
const packageZip = fn<(typeof SIGN_OFF_SUPPLIES.reviews)["packageZip"]>(() =>
  Promise.resolve(new File([], "approval-package.zip")),
);

const DOWNLOAD_SUPPLIES = Object.assign({}, TAILORED_SUPPLIES, {
  reviews: Object.assign({}, TAILORED_SUPPLIES.reviews, { packageZip }),
});

// A saved reviewer as the Settings list draws them.
function reviewerRow(id: string, name: string, persona: string) {
  return {
    id,
    cells: [
      {
        property: "name",
        label: "Name",
        optional: false,
        text: name,
        problem: null,
      },
      {
        property: "persona",
        label: "Persona",
        optional: false,
        text: persona,
        problem: null,
      },
      {
        property: "email",
        label: "Email",
        optional: true,
        text: "",
        problem: null,
      },
      {
        property: "goal",
        label: "Goal",
        optional: true,
        text: "",
        problem: null,
      },
    ],
  };
}

const meta = {
  title: "Screens/Approvals",
  component: ScreenStory,
  args: {
    screen: signOffScreen,
    state: "open",
    input: {},
    project: {},
    supplies: SIGN_OFF_SUPPLIES,
  },
} satisfies Meta<typeof ScreenStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Card A before any package is filed: no reviewer is on, so the main action skips. */
export const PickNone: Story = {
  args: { supplies: FIRST_SUPPLIES },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("button", { name: "Skip" }),
    ).toBeVisible();
  },
};

/** Card A with Brian on: the main action generates the approval packages. */
export const PickOne: Story = {
  args: { supplies: FIRST_SUPPLIES },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const brian = await canvas.findByRole("checkbox", { name: /^Brian Fox/ });
    await userEvent.click(brian);
    await expect(brian).toBeChecked();
    await expect(
      await canvas.findByRole("button", { name: "Generate approval packages" }),
    ).toBeVisible();
  },
};

/** Card A with both saved reviewers on. */
export const PickTwo: Story = {
  args: { supplies: FIRST_SUPPLIES },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("checkbox", { name: /^Brian Fox/ }),
    );
    await userEvent.click(
      await canvas.findByRole("checkbox", { name: /^Priya Nair/ }),
    );
    await expect(
      await canvas.findByRole("button", { name: "Generate approval packages" }),
    ).toBeVisible();
  },
};

/** Card A once a package is filed: the main action starts sign-off, which opens card B. */
export const PickFiled: Story = {
  args: { supplies: PICK_SUPPLIES },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("checkbox", { name: /^Priya Nair/ }),
    );
    await expect(
      await canvas.findByRole("button", { name: "Continue to approval" }),
    ).toBeVisible();
  },
};

/** Card B with one reviewer says that reviewer's package is ready. */
export const ResponsesOne: Story = {
  args: { supplies: ONE_SUPPLIES },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", {
        name: "Brian Fox's approval package is ready",
      }),
    ).toBeVisible();
  },
};

/** Card B with two reviewers says their packages are ready. */
export const ResponsesTwo: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", {
        name: "The approval packages are ready",
      }),
    ).toBeVisible();
  },
};

/** Brian approved; Priya requests changes, so only her row takes notes. */
export const ResponsesWantsChanges: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const brian = within(
      await canvas.findByRole("radiogroup", { name: "What Brian Fox said" }),
    );
    const priya = within(
      await canvas.findByRole("radiogroup", { name: "What Priya Nair said" }),
    );
    await userEvent.click(brian.getByRole("radio", { name: "Approved" }));
    await userEvent.click(
      priya.getByRole("radio", { name: "Request changes" }),
    );
    const notes = canvas.getByRole("textbox", { name: "Priya Nair notes" });
    await userEvent.type(
      notes,
      "Say where the Saturday staffing numbers come from.",
    );
    await expect(
      canvas.queryByRole("textbox", { name: "Brian Fox notes" }),
    ).toBeNull();
    await expect(
      canvas.getByRole("button", { name: "Send changes" }),
    ).toBeEnabled();
  },
};

/**
 * Nothing is sent until every reviewer has a choice; the action then says whether the build goes
 * ahead or the changes go back.
 */
export const ResponsesEveryoneChosen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const brian = within(
      await canvas.findByRole("radiogroup", { name: "What Brian Fox said" }),
    );
    const priya = within(
      canvas.getByRole("radiogroup", { name: "What Priya Nair said" }),
    );
    await userEvent.click(brian.getByRole("radio", { name: "Approved" }));
    await expect(
      canvas.getByRole("button", { name: "Proceed to build" }),
    ).toBeDisabled();
    await userEvent.click(priya.getByRole("radio", { name: "Skip" }));
    await expect(
      canvas.getByRole("button", { name: "Proceed to build" }),
    ).toBeEnabled();
    await userEvent.click(
      priya.getByRole("radio", { name: "Request changes" }),
    );
    await expect(
      canvas.getByRole("button", { name: "Send changes" }),
    ).toBeEnabled();
  },
};

/**
 * Brian's deck, tailored to him as a technical CTO, open as a row of whole thumbnails that leaves
 * his choices in view.
 */
export const ResponsesDeck: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "View slides for Brian Fox" }),
    );
    await canvas.findByRole("button", { name: "Slide 2 of 2" });
    const brian = within(
      canvas.getByRole("radiogroup", { name: "What Brian Fox said" }),
    );
    await expect(brian.getByRole("radio", { name: "Approved" })).toBeVisible();
  },
};

/** A thumbnail opens its slide large over the page; Previous and Next step through the deck. */
export const ResponsesSlideLarge: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "View slides for Brian Fox" }),
    );
    await userEvent.click(
      await canvas.findByRole("button", { name: "Slide 2 of 2" }),
    );
    const dialog = within(await within(document.body).findByRole("dialog"));
    // The dialog fades in, so it is visible once its opening has run.
    await waitFor(() =>
      expect(dialog.getByText("How it is built")).toBeVisible(),
    );
    await expect(dialog.getByRole("button", { name: "Next" })).toBeDisabled();
    await userEvent.click(dialog.getByRole("button", { name: "Previous" }));
    await expect(
      await dialog.findByText("1 / 2", { selector: "span[aria-live]" }),
    ).toBeVisible();
  },
};

/**
 * Package 1 was tailored to Brian and package 2 to Priya before the round started on package 2:
 * each reviewer downloads their own package, the one their slides show.
 */
export const ResponsesDownload: Story = {
  args: { supplies: DOWNLOAD_SUPPLIES },
  beforeEach: () => {
    packageZip.mockClear();
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "View slides for Brian Fox" }),
    );
    await expect(await canvas.findByText("How it is built")).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Download approval package for Brian Fox",
      }),
    );
    await waitFor(() =>
      expect(packageZip).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({ reviewerId: "reviewer-brian" }),
      ),
    );
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Download approval package for Priya Nair",
      }),
    );
    await waitFor(() =>
      expect(packageZip).toHaveBeenLastCalledWith(
        2,
        expect.objectContaining({ reviewerId: "reviewer-priya" }),
      ),
    );
  },
};

/**
 * The card opens again on a round where Brian is recorded as requesting changes: his choice and notes
 * are set already, and marking only Priya sends Brian's recorded feedback, not a skip.
 */
export const ResponsesRecorded: Story = {
  beforeEach: () => {
    recordedSubmit.mockClear();
  },
  render: () => (
    <SignOffView
      prepared={{
        input: {},
        data: { reviewers: undefined },
        project: {},
        facts: [],
        resources: {
          documents: RECORDED_SUPPLIES.documents,
          reviews: RECORDED_SUPPLIES.reviews,
        },
      }}
      draft={{}}
      setDraft={fn()}
      submit={recordedSubmit}
      submitting={false}
      fault={undefined}
      place="card"
      answer={undefined}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const brian = within(
      await canvas.findByRole("radiogroup", { name: "What Brian Fox said" }),
    );
    const priya = within(
      canvas.getByRole("radiogroup", { name: "What Priya Nair said" }),
    );
    await expect(
      brian.getByRole("radio", { name: "Request changes" }),
    ).toBeChecked();
    await expect(
      canvas.getByRole("textbox", { name: "Brian Fox notes" }),
    ).toHaveValue(BRIAN_NOTES);
    await userEvent.click(priya.getByRole("radio", { name: "Approved" }));
    await userEvent.click(canvas.getByRole("button", { name: "Send changes" }));
    await waitFor(() =>
      expect(recordedSubmit).toHaveBeenCalledWith({
        roundId: "round-1",
        packageVersion: 1,
        reviewers: [
          {
            reviewerId: "reviewer-brian",
            name: BRIAN.name,
            persona: BRIAN.persona,
            choice: "feedback",
            notes: BRIAN_NOTES,
          },
          {
            reviewerId: "reviewer-priya",
            name: PRIYA.name,
            persona: PRIYA.persona,
            choice: "approve",
          },
        ],
      }),
    );
  },
};

/** Every reviewer is recorded but the answer was never sent: card B stays, so the person can send it. */
export const ResponsesAllRecorded: Story = {
  args: { supplies: DECIDED_SUPPLIES },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", {
        name: "The approval packages are ready",
      }),
    ).toBeVisible();
    await expect(canvas.queryByText("Who should approve this?")).toBeNull();
    await expect(
      canvas.getByRole("button", { name: "Send changes" }),
    ).toBeEnabled();
  },
};

/** The answers are recorded on the round. */
export const Answered: Story = {
  args: {
    state: "answered",
    output: {
      roundId: "round-1",
      packageVersion: 1,
      reviewers: [BRIAN_APPROVED, PRIYA_FEEDBACK],
    },
  },
};

/** The person skipped sign-off, which cancels its plan step. */
export const Skipped: Story = {
  args: { state: "answered", output: { chose: "skip", step: "sign-off" } },
};

/** The workspace's saved reviewers in Settings, which every new round starts with. */
export const SavedReviewers: Story = {
  render: () => (
    <PluginSettingsView
      plugins={[
        {
          plugin: "stakeholder-approvals",
          label: approvalSettings.title,
          enabled: true,
          enabledProblem: null,
          save: null,
          incomplete: false,
          fields: [
            {
              key: "reviewers",
              label: REVIEWERS_FIELD.label,
              description: REVIEWERS_FIELD.description,
              problem: null,
              control: {
                kind: "list",
                rows: [
                  reviewerRow(BRIAN.id, BRIAN.name, BRIAN.persona),
                  reviewerRow(PRIYA.id, PRIYA.name, PRIYA.persona),
                ],
              },
            },
          ],
        },
      ]}
      fault={null}
      onRetryRead={fn()}
      onToggle={fn()}
      onText={fn()}
      onRowText={fn()}
      onAddRow={fn(() => "ws-rev-new")}
      onRemoveRow={fn()}
    />
  ),
};
