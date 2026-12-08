/** A slider's four stops, from strongly its left side (1) to strongly its right side (4). */
export type Position = 1 | 2 | 3 | 4;

/**
 * One slider's words: its name for assistive tech, its two sides and what each stop means for the
 * design, from 1 to 4.
 */
export type Axis<Id extends string = string> = {
  id: Id;
  label: string;
  left: string;
  right: string;
  captions: readonly [string, string, string, string];
  start: Position;
};
