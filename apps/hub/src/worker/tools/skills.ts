// Agent Skills disclosed progressively: the tool description lists each skill's name and when to
// use it; a call returns the skill's instructions, or one of the reference files they point to.
import { type } from "arktype";
import { defineTool, type PluginTool } from "@corbits-builder/plugin/tools";
import {
  noSkill,
  noSkillFile,
  readSkillDescription,
  skillPart,
} from "../../config/tools.ts";

/** A plugin's skills, each its files by path, SKILL.md first. */
export type Skills = Readonly<Record<string, Readonly<Record<string, string>>>>;

const ReadSkill = type({
  "+": "reject",
  name: "string > 0",
  "file?": "string > 0",
  "part?": "number.integer > 0",
});

// A file is read in parts that fit a tool result whole; a designer reading back a 12000-character
// SKILL.md that was cut never reached its end.
const PART_CHARS = 8000;

const describe = (skill: Readonly<Record<string, string>>) =>
  skill["SKILL.md"]?.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? "";

export function readSkillTool(skills: Skills): PluginTool {
  const names = Object.keys(skills);
  return defineTool({
    name: "read_skill",
    description: readSkillDescription(
      Object.entries(skills).map(([name, skill]) => ({
        name,
        description: describe(skill),
      })),
    ),
    input: ReadSkill,
    run: (input) => {
      // Writers asked for problem_brief and product_requirements, the document kinds their task
      // names; a skill is named for its kind with hyphens.
      const name = input.name.replaceAll("_", "-");
      const skill = Object.hasOwn(skills, name) ? skills[name] : undefined;
      if (!skill) return { content: noSkill(input.name, names), isError: true };
      const file = input.file ?? "SKILL.md";
      const content = Object.hasOwn(skill, file) ? skill[file] : undefined;
      if (content === undefined)
        return {
          content: noSkillFile(input.name, file, Object.keys(skill)),
          isError: true,
        };
      const parts = Math.max(1, Math.ceil(content.length / PART_CHARS));
      if (parts === 1) return content;
      const part = Math.min(input.part ?? 1, parts);
      const slice = content.slice((part - 1) * PART_CHARS, part * PART_CHARS);
      return `${slice}\n${skillPart(part, parts)}`;
    },
  }) as PluginTool;
}
