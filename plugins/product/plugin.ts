import { definePlan, definePlugin } from "@corbits-builder/plugin";

export const buildWebAppPlan = definePlan({
  handle: "build-web-app",
  description:
    "A ready-made plan for a new site or app people open in a browser, from the person's idea to a working app: brief, requirements, design, build plan, optional stakeholder sign-off, then the build and a user manual.",
  when: "The person wants a new site or web app opened in a browser, from a brief idea or a detailed spec.",
  guidance: `# Build a web app from an idea

The person ends with a working web app and a user manual. The brief, requirements, design and build plan come first so they can steer; the coder builds from those filed documents, so each is saved even when approvals are left to Builder. Save requirements.outline alongside product requirements so guided-design can run decide-layout (otherwise skip decide-layout). In that same save, set the project value design.form-factor to the kinds of screen it is for, such as [{"is":"web-app"}] or [{"is":"phone-app","platform":"ios"}], since no design starts without it; with several, craft and review a design for each, naming it as formFactor in both inputs. Once the build plan is approved, start coder build. If stakeholder approval is still open, Builder shows the sign-off screen first and holds the build. When the person picks reviewers, have the presenter file an approval package for each reviewer, then start coder build again so the sign-off screen returns. When a reviewer gives feedback, revise what their notes ask for, have the presenter file a new package, and start coder build again. When they skip or sign off, Builder resumes the held build automatically. The manual shows a first-time user each task in plain words. Have the coder write docs/USER-MANUAL.md and screenshots in docs/manual/ with builder execute coder change, where the Manual tab reads them; then save the updated app with builder files save app and save that single Markdown file with builder files save app/docs/USER-MANUAL.md --kind user_manual, never a folder.`,
  steps: [
    { title: "Write the brief", kind: "problem_brief", optional: true },
    {
      title: "Write the requirements",
      kind: "product_requirements",
      approval: { of: ["problem_brief"], when: "optional", before: "design" },
    },
    {
      plugin: "designer",
      action: "design-application",
      title: "Choose the look",
      requires: ["filed:product_requirements"],
      approval: {
        of: ["product_requirements"],
        when: "optional",
        before: "design",
      },
    },
    {
      plugin: "designer",
      action: "decide-layout",
      title: "Decide the layout",
      optional: true,
      requires: ["filed:product_requirements"],
      after: { plugin: "designer", action: "design-application" },
      approval: {
        of: ["product_requirements"],
        when: "optional",
        before: "design",
      },
    },
    {
      plugin: "designer",
      action: "mockup",
      title: "Craft your design",
      requires: ["filed:product_requirements"],
      after: { plugin: "designer", action: "decide-layout" },
      approval: {
        of: ["product_requirements"],
        when: "optional",
        before: "design",
      },
    },
    {
      plugin: "designer",
      action: "review",
      title: "Review the design",
      requires: ["filed:design_option"],
    },
    {
      title: "Write the build plan",
      kind: "build_plan",
      requires: ["filed:design_option"],
      approval: {
        of: ["product_requirements", "design"],
        when: "optional",
        before: "build",
      },
    },
    {
      plugin: "stakeholder-approvals",
      action: "sign-off",
      title: "Get stakeholder approval",
      optional: true,
      requires: ["filed:build_plan"],
      approval: { of: ["build_plan"], when: "optional", before: "build" },
    },
    {
      plugin: "coder",
      action: "build",
      title: "Build the app",
      requires: [],
      after: { plugin: "stakeholder-approvals", action: "sign-off" },
      approval: {
        of: ["build_plan", "design"],
        when: "optional",
        before: "build",
      },
    },
    {
      title: "Write the user manual",
      kind: "user_manual",
      requires: ["app_exists"],
    },
  ],
});

export default definePlugin({
  handle: "product",
  label: "Product",
  description:
    "Product planning, research, estimating, and document writing skills, plus the 0-to-1 web app plan.",
  when: "The person wants to plan a new product, write a brief or requirements, research options, or estimate time and cost.",
  plans: [buildWebAppPlan],
});
