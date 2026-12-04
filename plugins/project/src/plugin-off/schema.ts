import { type } from "arktype";

// The person skips the step, which cancels it; a typed reply answers instead.
export const Output = type({ "+": "reject", chose: "'skip'" });
