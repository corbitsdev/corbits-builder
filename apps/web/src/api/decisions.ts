import type { Wait } from "./types.ts";
import { isInputPark, readConversationEvents } from "./conversation.ts";

export async function openDecisions(projectId: string): Promise<Wait[]> {
  const conversation = await readConversationEvents(projectId);
  if (conversation.runId === null) return [];
  // Only the latest input park is the person's move; earlier parks that a
  // later SignalReceived released are not waiting on anything.
  const park = [...conversation.events].reverse().find(isInputPark);
  const released =
    park !== undefined &&
    conversation.events.some(
      (event) => event.seq > park.seq && event.type === "SignalReceived",
    );
  if (park === undefined || released) return [];
  return [{ runId: conversation.runId, park: { seq: park.seq } }];
}
