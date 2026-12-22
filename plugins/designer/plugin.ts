import { definePlan, definePlugin } from "@corbits-builder/plugin";

export const GUIDED_DESIGN_STEPS = [
  {
    plugin: "designer",
    action: "design-application",
    title: "Choose the look",
    requires: [],
  },
  {
    plugin: "designer",
    action: "decide-layout",
    title: "Decide the layout",
    optional: true,
    requires: [],
    after: { plugin: "designer", action: "design-application" },
  },
  {
    plugin: "designer",
    action: "mockup",
    title: "Craft your design",
    requires: [],
    after: { plugin: "designer", action: "decide-layout" },
  },
  {
    plugin: "designer",
    action: "review",
    title: "Review the design",
    requires: ["filed:design_option"],
  },
] as const;

export const guidedDesignPlan = definePlan({
  handle: "guided-design",
  description:
    "A ready-made plan for a design on its own, from a new look to a redesign: choose the look, decide the layout, craft the design, then review it.",
  when: "The person wants a look or design on its own: a new look, a few design ideas or directions to pick from, or a redesign.",
  guidance: `# Design a look

The person ends with a design they approved: every screen in the look they chose, which a later build follows. The cheap choices come first so they steer before the slow part: the look on the quick designs, then the layout (skip decide-layout when requirements.outline is absent), then the full design draft, then review. When the person supplies inspiration without picking a palette and pairing, pass their inspiration in lookIdeas and set createTheme: true when starting designer mockup. When they ask to see a few ideas or directions, ideas pick the look in place of Choose the look: designer mockup ideas, shown side by side on designer choose, and the picked idea goes on through the layout to its full design draft.`,
  whenSaved: {
    "design.form-factor":
      "design.form-factor lists the kinds of screen this is for. When it lists several, one mockup call without formFactor makes and files a design for each; then open one review, which shows every design that waits.",
  },
  steps: GUIDED_DESIGN_STEPS,
});

export default definePlugin({
  handle: "designer",
  label: "Designer",
  description:
    "Designs how an interface could look, such as a web app, a phone app, a dashboard or a marketing page, for the person to review, compare and approve, and lets them choose its look, layout, fonts and colors.",
  when: "The person wants to see how something could look, try or approve a design, or choose its look, fonts or colors.",
  agents: {
    designer: {
      prompt: "./src/prompt.ts",
      skills: "./skills",
      workspace: "./src/workspace.ts",
      inputs: "./src/inputs.ts",
      files: "design",
      network: "none",
      review: {
        message: "./src/self-review.md",
        setting: "selfReview",
        minutes: 8,
      },
    },
  },
  pluginSettings: "./src/settings.ts",
  starters: {
    designer: "./src/start.ts",
  },
  checks: "./src/form-factors.ts",
  actions: {
    mockup: {
      reads: [
        "design.form-factor",
        "brand.guidelines",
        "look.font-primary",
        "look.font-secondary",
        "look.color-primary",
        "look.color-background",
        "layout.navigation",
        "layout.records",
        "layout.details",
      ],
      returns: ["filed:design_option"],
      start: { workflow: "designer" },
      presents: ["choose", "review"],
    },
    review: {
      requires: [["filed:design_option"]],
      reads: ["design.form-factor"],
      returns: ["design_chosen"],
      host: ["design", "designs"],
    },
    choose: {
      requires: [["filed:design_option"]],
      reads: ["design.form-factor"],
      host: ["designConcepts"],
    },
    "design-application": {
      reads: [
        "design.form-factor",
        "design.theme",
        "design.tokens",
        "design.sliders",
        "design.overrides",
      ],
      host: ["documents"],
    },
    "decide-layout": {
      reads: ["design.form-factor", "requirements.outline"],
    },
  },
  facts: {
    "filed:design_option": "a design option is filed",
    design_chosen: "the person approved a design from the design options",
  },
  design: {
    formFactors: "./form-factors",
    themes: "./themes",
    looks: [
      {
        id: "modern-sleek",
        label: "Sleek modern",
        theme: "modern-sleek",
        direction:
          "Cool neutrals, ink for the main action and one violet accent, soft layered shadows instead of borders, a top bar, stat cards and roomy tables in a centered column; for customer-facing apps and dashboards.",
      },
      {
        id: "workbench",
        label: "Workbench",
        theme: "workbench",
        direction:
          "Warm paper-white surfaces, ink text, one deep teal accent, strict status colors, Avenir Next with tabular mono figures, dense tables for records.",
      },
      {
        id: "editorial",
        label: "Editorial",
        theme: "editorial",
        direction:
          "Warm paper, ink and one rubric red, a display serif over an old-style text serif, a centered masthead, rules instead of boxes, typeset catalogs and records that read as articles; for guides, catalogs and reference.",
      },
      {
        id: "friendly",
        label: "Friendly",
        theme: "friendly",
        direction:
          "Warm cream, white cards with big radii and one coral, a large humanist sans, records as cards with icon tiles and big numbers, a bottom tab bar and floating action on a phone; for consumer and personal apps.",
      },
      {
        id: "console",
        label: "Console",
        theme: "console",
        direction:
          "Dark in both modes, monospace for every figure, a condensed sans for labels, color only for state and one acid lime action, KPI tiles with sparklines and a live event stream beside a dense table; for monitoring, data and developer tools.",
      },
    ],
    tokens: {
      sets: "design.tokens",
      use: "design.theme",
    },
  },
  values: {
    "design.form-factor": {
      about:
        'The kinds of screen the product is for, a list with an entry for each, such as [{ "is": "phone-app", "platform": "ios" }]. is names one of the designer\'s form factors: web-app, phone-app (platform ios or android) or watch-app, or one written for this project in design.form-factors. Include the platform when the person named one: an iPhone app is ios. A web app people mostly use on a phone is { "is": "web-app", "size": "phone" }: size names the size it is designed at first. Save it before the first design, from what the person said or by asking them. Each form factor gets a design of its own.',
      type: "json",
      quiet: true,
    },
    "design.form-factors": {
      about:
        "The form factors written for this project because none of the designer's own fits, by name, each with its FORM-FACTOR.md and sizes.json. The create-form-factor skill says how to write and save one.",
      type: "json",
      quiet: true,
    },
    "brand.guidelines": {
      about:
        "The brand's guidelines: voice, tone, and what to do and avoid, in the person's words, at a link they gave, or in a file they attached.",
      type: ["text", "link", "file"],
    },
    "requirements.outline": {
      about:
        "The app's outline from its product requirements, for designing its layout: whether people mostly use it on a phone or a computer, its sections with their pages, and its lists of records with their fields and whether people compare them.",
      type: "json",
    },
    "look.font-primary": {
      about: "The font for headings and text.",
      type: "text",
    },
    "look.font-secondary": {
      about: "The font for code and figures.",
      type: "text",
    },
    "look.color-primary": {
      about: "The brand color of buttons and links.",
      type: "text",
    },
    "look.color-background": {
      about: "The page color behind everything.",
      type: "text",
    },
    "design.theme": {
      about:
        "The id of the set of design tokens in use for the person's app, which the designer's design-application screen saves beside the sets in design.tokens. A quick design's set is saved under the design's id, and a set of the person's own under custom.",
      type: "text",
    },
    "design.tokens": {
      about:
        "The sets of design tokens saved for the person's app, by id: an object of W3C Design Tokens files that the designer's design-application screen saves.",
      type: "json",
    },
    "design.sliders": {
      about:
        "Where the person left the four aesthetic sliders on the designer's design-application screen, as { values: each slider's stop from 1 to 4 by id, notes: what they typed beside them, when anything }. Saved with the custom set they shaped, whose corners came from the friendly-authority slider, and null once a set of any other making is saved.",
      type: "json",
    },
    "design.overrides": {
      about:
        "What the person added on the design-application screen's aesthetic scorecard, as { inspiration: cards for what they showed or told Builder, comments: their comments on the scorecard's cards }. Saved and cleared with design.sliders.",
      type: "json",
    },
    "layout.navigation": {
      about:
        "The person's choice of how people move between the app's sections, sidebar or top-bar, which a design draft follows over its theme's own navigation.",
      type: "text",
    },
    "layout.records": {
      about:
        "The person's choice of how the app shows its lists of records, table or cards, which a design draft follows over its theme's own lists.",
      type: "text",
    },
    "layout.details": {
      about:
        "What the person added in their own words beside their layout choices, which a design draft follows with them.",
      type: "text",
    },
  },
  plans: [guidedDesignPlan],
});
