import { expect, test } from "bun:test";
import { type } from "arktype";
import { NO_COMMENTS } from "@corbits-builder/plugin-ui/comments";
import {
  AlsoCard,
  DesignOverrides,
  startingValue,
  type Axis,
} from "./schema.ts";

const axis = (id: string, start: Axis["start"]): Axis => ({
  id,
  label: id,
  left: "left",
  right: "right",
  captions: ["first", "second", "third", "fourth"],
  start,
});

const card = { id: "a", title: "Serifs for headings only", from: "You said" };

const pin = {
  id: "p1",
  target: "friendly-authority/corners",
  label: "Very rounded corners",
  at: { x: 0.5, y: 0.5 },
};

test("the starting value holds every axis at its start", () => {
  expect(startingValue([axis("warm", 1), axis("bold", 3)])).toEqual({
    warm: 1,
    bold: 3,
  });
});

test("an Also card the person said or objected to quotes their own words", () => {
  expect(AlsoCard({ ...card, source: "said" })).toBeInstanceOf(type.errors);
  expect(AlsoCard({ ...card, source: "objected" })).toBeInstanceOf(type.errors);
  expect(
    AlsoCard({ ...card, source: "said", quote: "Plainer body text" }),
  ).not.toBeInstanceOf(type.errors);
});

test("only an inspiration card shows pictures, and it has no words to quote", () => {
  expect(
    AlsoCard({ ...card, source: "said", quote: "Plain", images: ["a.png"] }),
  ).toBeInstanceOf(type.errors);
  expect(
    AlsoCard({ ...card, source: "inspiration", quote: "Plain" }),
  ).toBeInstanceOf(type.errors);
  expect(
    AlsoCard({ ...card, source: "inspiration", images: ["a.png"] }),
  ).not.toBeInstanceOf(type.errors);
});

test("an inspiration card with pictures has at least one", () => {
  expect(
    AlsoCard({ ...card, source: "inspiration", images: [] }),
  ).toBeInstanceOf(type.errors);
});

test("two Also cards never share an id, since comments find a card by it", () => {
  const said = { ...card, source: "said", quote: "Plain" };
  expect(
    DesignOverrides({ also: [said, said], comments: NO_COMMENTS }),
  ).toBeInstanceOf(type.errors);
  expect(
    DesignOverrides({
      also: [said, { ...said, id: "b" }],
      comments: NO_COMMENTS,
    }),
  ).not.toBeInstanceOf(type.errors);
});

test("a saved comment takes no keys the comment model doesn't know", () => {
  const comment = { ...pin, text: "Softer" };
  expect(
    DesignOverrides({
      also: [],
      comments: { comments: [comment], writing: null },
    }),
  ).not.toBeInstanceOf(type.errors);
  expect(
    DesignOverrides({
      also: [],
      comments: { comments: [{ ...comment, colour: "red" }], writing: null },
    }),
  ).toBeInstanceOf(type.errors);
});
