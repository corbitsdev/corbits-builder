import { expect, test } from "bun:test";
import { startingValue, type Axis } from "./schema.ts";

const axis = (id: string, start: Axis["start"]): Axis => ({
  id,
  label: id,
  left: "left",
  right: "right",
  captions: ["first", "second", "third", "fourth"],
  start,
});

test("the starting value holds every axis at its start", () => {
  expect(startingValue([axis("warm", 1), axis("bold", 3)])).toEqual({
    warm: 1,
    bold: 3,
  });
});
