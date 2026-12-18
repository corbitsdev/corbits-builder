import { COORDINATOR as ROLE } from "../plugins/catalog.ts";

/** The coordinator's role, and the director ref its runs start with. */
export const COORDINATOR = { ...ROLE, ref: "coordinator" } as const;
