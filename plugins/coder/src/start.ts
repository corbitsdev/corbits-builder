import { type } from "arktype";
import {
  AppStarter,
  formFactorText,
  starterValues,
  StartRefusal,
  WEB_APP,
  defineStarter,
  taskMessage,
  type DesignedFormFactors,
  type Filed,
  type Kept,
} from "@corbits-builder/plugin";
import {
  APP_CHANGE_NOTE,
  CODER_INPUTS,
  NO_DOCUMENTS_NOTE,
  STARTER_NAMES,
  STARTERS,
  WORKSPACE_MAP_BULLET,
  WORKSPACE_MAP_NOTE,
} from "./contract.ts";

const CoderStart = type({
  "+": "reject",
  workflow: "'coder'",
  correlation: "string > 0",
  app: type.or("'new'", "'existing'"),
});
// The build action may also name a starter, which a change does not.
const CoderStartInput = type({
  instruction: "string",
  "[string]": "unknown",
});

const namesOf = (names: readonly string[]) =>
  names.map((name) => `"${name}"`).join(" and ");

/**
 * That a form factor's HTML mockup is not the product, for each that is not a web app. It names no
 * stack: on a first build that is the build plan's, or the person's.
 */
function productNote(products: readonly string[], firstBuild: boolean) {
  if (products.length === 0) return "";
  const names = namesOf(products);
  const note = `Build ${names} as what the name says, not as a web page at that size. A mockup is HTML only to show the screens, so it does not decide the stack:`;
  return firstBuild
    ? `${note} the build plan and the instruction do, and no starter is required. If they call for web pages or the web-app starter for ${names} without saying the person chose the web, write no code and reply that its stack needs the person's decision.\n\n`
    : `${note} the project's code and the instruction do.\n\n`;
}

/**
 * A coder's opening: startHere names the filed documents and the design, in the host's own words for
 * a web app or no form factor, with a line for each form factor the approved design holds; note says
 * what kind of product those are that are not web apps, and which form factors await their design.
 */
function openingOf(
  filed: Filed,
  formFactors: DesignedFormFactors | undefined,
  firstBuild: boolean,
) {
  if (formFactors === undefined)
    return { startHere: filed.startHere(CODER_INPUTS, true), note: "" };
  const design = filed.versions.get("design");
  const { held, lacking } = formFactors;
  const waiting = lacking.map(formFactorText).join("; ");
  const products = (design === undefined ? lacking : held)
    .filter(({ key }) => key !== WEB_APP)
    .map(({ label }) => label);
  const note = productNote(products, firstBuild);
  const startHere = filed.startHere(CODER_INPUTS, products.length === 0);
  if (design === undefined)
    return {
      startHere,
      note: `The project is for ${waiting} and has no approved design.\n\n${note}`,
    };
  const approved = `design "${filed.document(design).title}" version ${String(design.version)}`;
  const lines = held.map(
    (part) =>
      `  - ${formFactorText(part)}, in ${approved}: .builder/${part.folder}index.html is the mockup of its screens.`,
  );
  // The host's own line for the design says its root page is the mockup, true of a web app alone.
  if (products.length > 0)
    lines.unshift(
      `- .builder/DESIGN.md: the approved ${approved}: the screens, states and flows of each form factor below. Its tokens are exact CSS in .builder/tokens.css. Build each form factor at its sizes:`,
    );
  const start = startHere ?? "Start here, read-only in your workspace:";
  return {
    startHere: `${[start.trimEnd(), ...lines].join("\n")}\n\n`,
    note:
      lacking.length === 0
        ? note
        : `${note}Do not build what the project is also for but has no approved design yet: ${waiting}. Build only what the approved ${approved} has screens for.\n\n`,
  };
}

// The web-app starter makes a web app, so a project saved for other form factors alone is not
// begun from it.
function refuseWebStarter(formFactors: DesignedFormFactors | undefined) {
  if (formFactors === undefined) return;
  const keys = [...formFactors.held, ...formFactors.lacking].map(
    ({ key }) => key,
  );
  if (keys.includes(WEB_APP)) return;
  const names = keys.join(", ");
  throw new StartRefusal(
    `No coder was started: the web-app starter makes a web app, and the project is for ${names}. Next: run builder execute coder build again without a starter, on the stack the build plan names for ${names}. If the plan names the web-app starter, settle the stack with the person and save the plan again first.`,
  );
}

// The project values a first build saves for the starter it names, or for none.
function startedFrom(name: unknown) {
  if (name === undefined) return starterValues(null);
  const found = STARTER_NAMES.find((each) => each === name);
  if (found === undefined) {
    const label = typeof name === "string" ? name : JSON.stringify(name);
    throw new StartRefusal(
      `${label}_not_a_starter: name one of ${STARTER_NAMES.join(", ")}, or none`,
    );
  }
  return starterValues({
    name: found,
    starter: AppStarter.assert(STARTERS[found]),
  });
}

function withWorkspaceMap(
  startHere: string | undefined,
  hasWorkspaceMap: boolean,
): string {
  if (startHere === undefined) {
    return hasWorkspaceMap
      ? NO_DOCUMENTS_NOTE + WORKSPACE_MAP_NOTE
      : NO_DOCUMENTS_NOTE;
  }
  if (!hasWorkspaceMap) return startHere;
  return `${startHere.trimEnd()}\n${WORKSPACE_MAP_BULLET}\n\n`;
}

// A change starts from the code as it is; a first build's manifest requires that there is none. A
// first build saves the starter it names, or that it names none, as the project's stack before the
// agent is assigned, and the host writes that starter's files as the project's first code.
export default defineStarter(
  CoderStart,
  CoderStartInput,
  async ({ correlation, app }, input, project, skills) => {
    let changeNote = "";
    let keep: (() => Kept) | undefined;
    const { facts, formFactors } = await project.state();
    if (app === "existing") changeNote = APP_CHANGE_NOTE;
    if (app === "new") {
      if (input["starter"] === "web-app") {
        refuseWebStarter(formFactors);
        if (!facts.has("filed:build_plan")) {
          throw new StartRefusal(
            'coder build with the "web-app" starter requires a filed build_plan so it is seeded at .inputs/build-plan.md. Next: save the build plan with builder files save <path> --kind build_plan, then run builder execute coder build again (or use starter "bare" for a small single-package project).',
          );
        }
      }
      keep = () => ({ values: startedFrom(input["starter"]) });
    }
    const hasWorkspaceMap =
      app === "existing" || input["starter"] !== undefined;
    const { runId } = await project.deploy({
      workflow: "coder",
      correlation,
      // The filed documents a coder works from and the chosen design; with none, the note that the
      // instruction is the whole assignment.
      assignment: (filed) => {
        const { startHere, note } = openingOf(
          filed,
          formFactors,
          app === "new",
        );
        return (
          withWorkspaceMap(startHere, hasWorkspaceMap) +
          note +
          skills +
          changeNote +
          taskMessage(input.instruction)
        );
      },
      keep,
    });
    return { runs: [{ runId }], notStarted: [] };
  },
);
