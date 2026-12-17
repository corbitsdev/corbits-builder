import { readFileSync } from "node:fs";
import path from "node:path";
import { onImportSpecifier, type Node, type Rule } from "../rule.ts";

// The room's own measures: the prompt box's and dock's heights, the room's corner controls and the
// fade into the box. The host sets and reads them; a plugin, or the kit it draws with, lays its page
// out with @corbits-builder/plugin-ui/page instead, so the room can change without them.
const ROOM_VARIABLE = /--(?:box-height|dock-[\w-]+|room-[\w-]+|frame-edge)\b/;

export const messageFor = (variable: string) =>
  `${variable} is the room's own measure, which only the host reads. Lay the page out with @corbits-builder/plugin-ui/page (PageTop, PageFoot, PageAside, PageBounded) instead.`;

type Literal = Node & { value?: unknown };
type TemplateElement = Node & { value?: { cooked?: string | null } };

const rule: Rule = {
  create: (context) => {
    const check = (node: Node, text: unknown) => {
      if (typeof text !== "string") return;
      const found = ROOM_VARIABLE.exec(text);
      if (found !== null)
        context.report({ node, message: messageFor(found[0]) });
    };
    return {
      ...onImportSpecifier((node, specifier) => {
        if (!specifier.startsWith(".") || !specifier.endsWith(".css")) return;
        if (context.filename === undefined) return;
        const file = path.resolve(
          context.cwd ?? "",
          path.dirname(context.filename),
          specifier,
        );
        let css: string;
        try {
          css = readFileSync(file, "utf8");
        } catch {
          return;
        }
        check(node, css);
      }),
      Literal: (node) => check(node, (node as Literal).value),
      TemplateElement: (node) =>
        check(node, (node as TemplateElement).value?.cooked),
    };
  },
};
export default rule;
