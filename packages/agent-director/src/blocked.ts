export const REPORT_BLOCKED = "report_blocked";
export const END_BLOCKED_RUN = "end_blocked_run";

/** The rule every specialist's system prompt carries, beside the tool that follows it. */
export const BLOCKED_RULE = `If the same thing fails twice for a reason you cannot change, stop and report it with ${REPORT_BLOCKED} instead of trying again. A refusal that says trying again will not help is such a reason.`;
