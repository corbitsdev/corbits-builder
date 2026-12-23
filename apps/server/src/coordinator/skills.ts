import { join } from "node:path";
import { type } from "arktype";
import { CATALOG, type Catalog } from "../plugins/catalog.ts";
import { words } from "../plugins/discover.ts";
import { isTurnedOff } from "../plugins/settings.ts";
import type { HostTool } from "@corbits-builder/isolation/tools";
import type { ResolvedPluginSettings } from "@corbits-builder/schemas/plugin-settings";
import {
  safeMkdirInside,
  writeBundle,
} from "@corbits-builder/isolation/safe-files";
import { refused } from "../projects/shared.ts";

type Skill = {
  plugin: string;
  description: string;
  files: Readonly<Record<string, string>>;
};

type Skills = ReadonlyMap<string, Skill>;

// As many as discover lists plugins.
const MAX_FOUND = 5;

const DiscoverSkillsCall = type({ query: "string > 0" });
const SkillsGetCall = type({ operation: "'get'", name: "string > 0" });

// Read by line, not as YAML: descriptions hold unquoted colons.
function describedBy(where: string, skillFile: string | undefined) {
  const front =
    skillFile === undefined
      ? undefined
      : /^---\n([\s\S]*?)\n---/.exec(skillFile)?.[1];
  const description =
    front === undefined
      ? undefined
      : /^description:\s*(.+)$/m.exec(front)?.[1]?.trim();
  if (!description)
    throw new Error(`${where}/SKILL.md has no description in its frontmatter`);
  return description;
}

/** Every skill by name; no two plugins bring a skill of the same name. */
function skillsOf(catalog: Catalog): Skills {
  const skills = new Map<string, Skill>();
  for (const [name, { plugin, files }] of catalog.skills)
    skills.set(name, {
      plugin,
      description: describedBy(`${plugin}'s ${name}`, files["SKILL.md"]),
      files,
    });
  return skills;
}

const SKILLS = skillsOf(CATALOG);

/** The skills of every plugin that is on. */
export function availableSkills(plugins: ResolvedPluginSettings): Skills {
  return new Map(
    [...SKILLS].filter(([, { plugin }]) => !isTurnedOff(plugins, plugin)),
  );
}

/** The skills that best fit a query: each asked word in a skill's name counts three, in its description one. */
export function skillsFound(skills: Skills, query: string) {
  const asked = words(query);
  const hits = (text: string) => {
    const field = words(text);
    return [...asked].filter((word) => field.has(word)).length;
  };
  return [...skills]
    .map(([name, { description }]) => ({
      name,
      description,
      score: 3 * hits(name.replaceAll("-", " ")) + hits(description),
    }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, MAX_FOUND)
    .map(({ name, description }) => ({ name, description }));
}

export function skillsForPlugin(skills: Skills, plugin: string) {
  return [...skills]
    .filter(([, skill]) => skill.plugin === plugin)
    .map(([name, { description }]) => ({ name, description }));
}

export function skillsText(
  found: readonly { name: string; description: string }[],
) {
  if (found.length === 0) return "";
  return `Skills; builder skills get <name> copies one into .skills/<name>/:\n${found.map(({ name, description }) => `- ${name}: ${description}`).join("\n")}`;
}

/** An agent's builder discover: the skills that fit what it needs. */
export function discoverSkills(available: () => Skills): HostTool {
  return {
    name: "discover",
    description:
      "Finds the skills that fit what you need: --query with words for the work.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Words for the work, such as: how long will this take.",
        },
      },
      required: ["query"],
    },
    run: async (raw) => {
      const call = DiscoverSkillsCall(raw);
      if (call instanceof type.errors || call.query.trim() === "")
        return refused(
          'Give your words: builder discover --query "what you need".',
        );
      const found = skillsFound(available(), call.query);
      return {
        content: skillsText(found) || `No skill fits "${call.query}".`,
        data: { skills: found },
      };
    },
  };
}

/** workspace is the caller's folder on the host, which holds its .skills. */
export function skillsCommand(
  workspace: string,
  available: () => Skills,
): HostTool {
  return {
    name: "skills",
    description:
      "Copies a skill that builder discover found into .skills/<name>/ in your workspace and lists its files.\n  get <name>",
    inputSchema: {
      type: "object",
      properties: {
        operation: { enum: ["get"] },
        name: {
          type: "string",
          description: "The skill's name, as discover lists it.",
        },
      },
      required: ["operation", "name"],
    },
    run: async (raw) => {
      const call = SkillsGetCall(raw);
      if (call instanceof type.errors) return refused(call.summary);
      const skill = available().get(call.name);
      if (skill === undefined)
        return refused(
          `No skill ${call.name}. builder discover --query "what you need" finds them.`,
        );
      const { files } = skill;
      const folder = join(".skills", call.name);
      try {
        await safeMkdirInside(workspace, folder);
      } catch {
        return refused(
          "Cannot install skill because .skills resolves outside your workspace.",
        );
      }
      await writeBundle(workspace, files, folder);
      const paths = Object.keys(files).map(
        (path) => `.skills/${call.name}/${path}`,
      );
      return {
        content: `Copied ${call.name}:\n${paths.join("\n")}`,
        data: { name: call.name, files: paths },
      };
    },
  };
}
