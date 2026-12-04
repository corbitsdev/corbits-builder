import { defineCheck, pass } from "@corbits-builder/plugin";

export default defineCheck({
  describe: {
    summary: "Says the panel is ready.",
    when: "Before the panel reviews.",
    failed: "Never fails.",
  },
  // Reading the note makes the hub re-run this check when the note changes.
  run: async (view) => {
    await view.values("panel.note");
    return pass("The panel is ready.");
  },
});
