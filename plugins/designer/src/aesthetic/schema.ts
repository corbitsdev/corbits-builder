import { type } from "arktype";

/** A slider's four stops, from strongly its left side (1) to strongly its right side (4). */
export const Position = type("1 | 2 | 3 | 4");
export type Position = typeof Position.infer;

export const STOPS: readonly Position[] = [1, 2, 3, 4];

/**
 * One slider's words: its name for assistive tech, its two sides and what each stop means for the
 * design, from 1 to 4.
 */
export const Axis = type({
  "+": "reject",
  id: "0 < string <= 64",
  label: "0 < string <= 120",
  left: "0 < string <= 40",
  right: "0 < string <= 40",
  captions: type("0 < string <= 160").array().exactlyLength(4),
  start: Position,
});
export type Axis = typeof Axis.infer;
