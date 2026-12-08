import { describe, expect, test } from "bun:test";
import { Output } from "@plugins/designer/src/pick-colours/schema.ts";
import { Output as ReviewOutput } from "@plugins/designer/src/review/schema.ts";
import {
  applyPinEvents,
  EMPTY_LAYOUT,
  saved,
} from "@plugins/designer/src/review/view.tsx";
import { draftOf } from "./screen-question.tsx";

describe("a screen's stored draft", () => {
  const read = draftOf(Output);

  test("keeps a draft with fields still to choose, and a whole answer", () => {
    expect(read({ primary: "#1d4ed8" })).toEqual({ primary: "#1d4ed8" });
    expect(read({})).toEqual({});
    expect(read({ primary: "#1d4ed8", background: "#ffffff" })).toEqual({
      primary: "#1d4ed8",
      background: "#ffffff",
    });
  });

  test("keeps unfinished text rather than silently restoring the previous colour", () => {
    expect(read({ primary: "#12" })).toEqual({ primary: "#12" });
    expect(read({ primary: "" })).toEqual({ primary: "" });
  });

  test("drops drafts with the wrong shape", () => {
    expect(read({ primary: "#1d4ed8", shade: "dark" })).toBeUndefined();
    expect(read(["#1d4ed8"])).toBeUndefined();
    expect(read("#1d4ed8")).toBeUndefined();
  });
});

describe("a mockup review's stored draft", () => {
  const read = draftOf(ReviewOutput);
  const at = { page: "index.html", tag: "a", box: [0, 0, 80, 20] } satisfies {
    page: string;
    tag: string;
    box: [number, number, number, number];
  };

  test("keeps every comment when one was pasted past the cap", () => {
    const { comments } = applyPinEvents(
      [{ at, text: "Bigger" }],
      EMPTY_LAYOUT,
      [
        {
          kind: "place",
          pin: { id: "a", at, spot: { spot: [0.5, 0.5], point: [40, 10] } },
        },
        ...saved("a", "Much bigger. ".repeat(100)),
      ],
    );
    expect(read({ comments })?.comments).toHaveLength(2);
  });
});
