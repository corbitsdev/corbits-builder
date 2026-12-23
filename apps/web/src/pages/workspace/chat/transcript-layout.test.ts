import { expect, test } from "bun:test";
import {
  EXISTING_CODE_LEAD,
  IMPORTED_PROJECT_LEAD,
  attachedNote,
} from "@corbits-builder/schemas/conversation";
import { projectOpening } from "./transcript-layout.tsx";

const note = attachedNote([".inputs/attached/prices.csv"]);

test.each([IMPORTED_PROJECT_LEAD, EXISTING_CODE_LEAD])(
  "a project's opening message yields the person's own words",
  (lead) => {
    const opened = (text: string) => projectOpening(text)?.prompt;
    expect(opened(`${lead}\n\n\nAdd wholesale.\n\nThen ship.`)).toBe(
      "Add wholesale.\n\nThen ship.",
    );
    expect(opened(`${lead}\n${note}\n\nAdd wholesale.`)).toBe("Add wholesale.");
    expect(opened(`${note}\n${lead}\n\nAdd wholesale.`)).toBe("Add wholesale.");
    expect(opened(`${lead}\n${note}`)).toBe("");
    expect(opened(lead)).toBe("");
  },
);

test("a message with attached files alone opens nothing", () => {
  expect(projectOpening(`${note}\nAdd wholesale.`)).toBeUndefined();
});
