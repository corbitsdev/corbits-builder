import { join } from "node:path";
import { HUB_NOTE_LEAD } from "@corbits-builder/schemas/conversation";

// A guard against a runaway design, not a target size. When real mockups need more room, raising
// it is a change to this constant alone.
export const MAX_DESIGN_BYTES = 4 * 1024 * 1024;

export const designSizeHint = (bytes: number, largest: string) =>
  `The design is ${bytes} bytes; the limit is ${MAX_DESIGN_BYTES} bytes (${MAX_DESIGN_BYTES / (1024 * 1024)} MiB). Largest files: ${largest}.`;
export const designTrimNote =
  "Trim repeated markup or unused assets in those files, then run check_design again.";

export const designChangedDuringCheck =
  "check failed: the design changed during checking. Run check_design again to validate and save.";
export const designCheckRunning =
  "Not started: a design check is already running. Wait for its result before checking again.";

export const DESIGNS = join(".builder", "designs");
// check-app also reads the design document beside the mockup.
export const DESIGN_DOC = join(".builder", "DESIGN.md");

export const DESIGN_PREVIEW_SHOTS = [
  {
    flag: "--preview-desktop",
    path: join(".builder", ".preview-desktop.png"),
    label: "Desktop preview (1280px):",
  },
  {
    flag: "--preview-phone",
    path: join(".builder", ".preview-phone.png"),
    label: "Phone preview (390px):",
  },
] as const;

export const designPreviewNote =
  "VISUAL REVIEW REQUIRED (not filed yet). Inspect both desktop (1280px) and phone (390px) screenshots above for clipped mobile tables, overlapping text or graphics, unreadable contrast, stacked vertical chrome pushing data below the fold, or duplicate controls. Fix any visible issues first, then call check_design again to file.";

export const checkDesignDefinition = {
  name: "check_design",
  description: `Runs check-app on the design as it is now: it serves ${DESIGNS} in a headless browser, opens its screens at desktop and phone widths, and checks that ${DESIGN_DOC} is filled in. The first passing check returns desktop and phone screenshots for inspection; call check_design again once satisfied to file the design option.`,
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
};

// The hub's note to the coordinator once the person chose a design option in the conversation.
export const designChosenNote = (concept: string, version: number) =>
  `${HUB_NOTE_LEAD}Design chosen: ${concept}.\n\nThe person chose the ${concept} design concept. It is filed as the design at version ${String(version)}, approved by them.`;
