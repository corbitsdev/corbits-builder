import { type } from "arktype";
import { Question } from "./questions.ts";

const point = type("0 < string <= 160");

// One way to build the app, as the approaches document compares it side by side.
const Approach = type({
  "+": "reject",
  id: Question.get("id"),
  name: "0 < string <= 80",
  summary: "0 < string <= 400",
  bestFor: "0 < string <= 200",
  pros: point.array().atLeastLength(1).atMostLength(6),
  cons: point.array().atLeastLength(1).atMostLength(6),
  effort: "'low' | 'medium' | 'high'",
  risks: point.array().atMostLength(5),
});

// The approaches an approaches document version compares, filed with that version.
export const ApproachesMeta = type({
  "+": "reject",
  approaches: Approach.array().atLeastLength(2).atMostLength(4),
  "recommended?": Approach.get("id"),
});
export type ApproachesMeta = typeof ApproachesMeta.infer;
