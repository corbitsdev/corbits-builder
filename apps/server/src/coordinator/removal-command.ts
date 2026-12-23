import type { HostTool, ToolResult } from "@corbits-builder/isolation/tools";
import { type } from "arktype";
import { removalActionsLeft, removalInSession } from "../projects/removal.ts";
import { refused, type SessionContext } from "../projects/shared.ts";

const REMOVAL =
  "Prints the next command of the project's removal, as in builder removal next. Run the line it prints. When its agent reports, save its document and values, then ask for the next one, until it prints nothing.\n" +
  "It prints each command once, whether or not the command succeeds. When it says to wait, end your turn: the report or the answer comes as your next message. The person deletes the project themselves.";

const RemovalCall = type({ "+": "reject", operation: "'next'" });

type ActionName = { plugin: string; action: string };

/** The command that hands out a removal's actions one at a time, offered while a removal is started. */
export function removalTools(
  session: SessionContext,
  needsSignIn: (action: ActionName) => Promise<boolean>,
): HostTool[] {
  if (session.project.data.removal === undefined) return [];
  return [
    {
      name: "removal",
      description: REMOVAL,
      inputSchema: {
        type: "object",
        properties: { operation: { enum: ["next"] } },
        required: ["operation"],
      },
      run: async (input) => {
        const call = RemovalCall(input);
        if (call instanceof type.errors) return refused(call.summary);
        return session.handingOut(() => nextAction(session, needsSignIn));
      },
    },
  ];
}

async function nextAction(
  session: SessionContext,
  needsSignIn: (action: ActionName) => Promise<boolean>,
): Promise<ToolResult> {
  const { underWay, left } = removalActionsLeft(
    removalInSession(session),
    session.options.access.pluginSettings(),
  );
  if (underWay !== undefined) {
    const { plugin, action } = underWay.action;
    return {
      content: underWay.signIn
        ? `Wait: ${plugin} ${action} needs the person to sign in on the open screen first.`
        : `Wait: ${plugin} ${action} is still running.`,
      data: { command: null, waitsFor: underWay.action },
    };
  }
  // An action that waits for the person holds up nothing that can run without them.
  let next = left[0];
  for (const each of left)
    if (!(await needsSignIn(each.action))) {
      next = each;
      break;
    }
  if (next === undefined) return { content: "", data: { command: null } };
  await session.project.record({
    type: "removal.action.started",
    key: next.key,
  });
  const command = `builder execute ${next.action.plugin} ${next.action.action}`;
  return { content: command, data: { command } };
}
