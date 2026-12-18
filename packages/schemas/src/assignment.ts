import { type } from "arktype";

// Builder's note to the coordinator, after a specialist's own words in its reply. The coordinator
// reads the reply whole; what the person is shown of it ends where this begins.
export const COORDINATOR_NOTE_LEAD =
  "\n\nBuilder's note to the coordinator, not written by the specialist: ";

// What a specialist's assignment may say it is to do.
export const SpecialistInstruction = type("string > 0").atMostLength(16384);
