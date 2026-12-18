import { describe, expect, test } from "bun:test";
import { wording } from "../../../config.ts";
import { overlayCloseLabel } from "./room-view-parts.tsx";

describe("overlayCloseLabel", () => {
  test("uses Close design for design reviews and design tabs, and Close otherwise", () => {
    expect(
      overlayCloseLabel({
        coverKind: "space",
        sideShows: "design_option",
        paneShown: null,
      }),
    ).toBe(wording.conversation.closeDesign);
    expect(
      overlayCloseLabel({
        coverKind: "project",
        sideShows: null,
        paneShown: "design_option:opt-1",
      }),
    ).toBe(wording.conversation.closeDesign);
    expect(
      overlayCloseLabel({
        coverKind: "project",
        sideShows: null,
        paneShown: "problem_brief",
      }),
    ).toBe(wording.conversation.closeOverlay);
  });
});
