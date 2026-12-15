import { INPUTS_DIRECTORY } from "@corbits-builder/schemas/app-files";

export type InputKind = keyof typeof INPUTS;

const INPUTS = {
  problem_brief: {
    file: "brief.md",
    use: "the problem, who has it and what success looks like",
  },
  constraints: {
    file: "constraints.md",
    use: "the bounds the project works within and why",
  },
  approaches: {
    file: "approaches.md",
    use: "the chosen way to build it and the alternatives set aside",
  },
  product_requirements: {
    file: "requirements.md",
    use: "who uses it, what they can do, its rules and hosting needs",
  },
  build_plan: {
    file: "build-plan.md",
    use: "the decisions on how it is built, the build order and the acceptance checklist",
  },
} as const;

export const isInputKind = (kind: string): kind is InputKind =>
  Object.hasOwn(INPUTS, kind);

export const inputPath = (kind: InputKind) =>
  `${INPUTS_DIRECTORY}/${INPUTS[kind].file}`;

export function inputFile(document: {
  kind: string;
  version: number;
  content: string;
}) {
  return `Filed ${document.kind}, version ${document.version}.\n\n${document.content}`;
}

export function startHere(
  documents: readonly { kind: InputKind; version: number }[],
  design?: number,
) {
  const lines = documents.map(
    ({ kind, version }) =>
      `- ${inputPath(kind)}: ${INPUTS[kind].use} (version ${version})`,
  );
  if (design !== undefined)
    lines.push(
      `- .builder/DESIGN.md and the mockup .builder/index.html: the approved design: its tokens (exact CSS in .builder/tokens.css), screens, states and flows (version ${design})`,
    );
  return `Start here, read-only in your workspace:\n${lines.join("\n")}\n\n`;
}
