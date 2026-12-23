import type { HostTool } from "@corbits-builder/isolation/tools";
import { type } from "arktype";
import { cleanName } from "../projects/project-name.ts";
import { refused, type SessionContext } from "../projects/shared.ts";

const SET_TITLE =
  'Names the project, which has no name yet and needs one as soon as it is clear what the person wants, as in builder set-title "Run Club".';

const SetTitleCall = type({ "+": "reject", title: "string" });

/** The command that names a project, offered only while it has no name. */
export function titleTools(session: SessionContext): HostTool[] {
  const { projectName } = session.options;
  if (projectName().state === "named") return [];
  return [
    {
      name: "set_title",
      description: SET_TITLE,
      inputSchema: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description: "A product name of two to four words.",
          },
        },
        required: ["title"],
      },
      run: async (input) => {
        const call = SetTitleCall(input);
        if (call instanceof type.errors) return refused(call.summary);
        const title = cleanName(call.title);
        if (title === undefined)
          return refused("Give one line of at most 40 characters.");
        // The person may have renamed the project since the command was offered.
        const current = projectName();
        if (current.state === "named")
          return refused("The project already has a name.");
        await current.set(title);
        return {
          content: `The project is now called ${title}.`,
          data: { title },
        };
      },
    },
  ];
}
