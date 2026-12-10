import { type } from "arktype";

export const LofiNavigation = type("'sidebar' | 'top-bar'");
export type LofiNavigation = typeof LofiNavigation.infer;
