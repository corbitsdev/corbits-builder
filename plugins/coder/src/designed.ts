import type { StarterProject } from "@corbits-builder/plugin";
import {
  FORM_FACTOR,
  FormFactorChoices,
  formFactorKey,
  formFactorsText,
  namedFormFactors,
  savedFormFactors,
  type FormFactorChoice,
} from "@corbits-builder/schemas/form-factor";

export const FORM_FACTORS_FIELD = {
  about: "The entries of design.form-factor this work is for.",
  onlyWhenSaved: FORM_FACTOR,
};

/** What a coder needs to know of a project that says which kinds of screen it is for. */
export const SEVERAL_NOTE = `The project may be for several kinds of screen:
- It may have several approved designs, one folder each in .builder/, such as a web app and a phone app. Build every one this work is for, and never replace what another one already has.
- It can hold several apps, such as a web app and a watch app. Give each new one its own folder, such as apps/watch, leave the others' files as they are, and report its run as a named target in stack.run.

`;

const NEW_KIND = `If this is a new kind of screen for the product, such as a phone app or a desktop app beside a website: save it in ${FORM_FACTOR}, run the designer for it, have the person approve, then call again.`;

/**
 * Why code work must wait for a design, with the steps that settle it, or undefined when it can
 * start. A project that never saved a form factor has none to name, so nothing is asked of it.
 */
export async function undesigned(
  given: unknown,
  project: Pick<StarterProject, "state" | "values">,
): Promise<string | undefined> {
  const saved = savedFormFactors(
    (await project.values([FORM_FACTOR]))[FORM_FACTOR],
  );
  if (saved.length === 0)
    return given === undefined
      ? undefined
      : `the project has no ${FORM_FACTOR} saved, so formFactors names nothing. For a change to what the project has, leave formFactors out. ${NEW_KIND}`;
  if (given === undefined)
    return `the call does not say which kinds of screen it is for. Add formFactors to the input with those it is for, from the project's own: ${JSON.stringify(saved)}. ${NEW_KIND}`;
  const inSaved = ({ is, ...rest }: FormFactorChoice) =>
    namedFormFactors(saved, { formFactor: is, ...rest });
  const named = FormFactorChoices.assert(given);
  const unsaved = named.filter((entry) => inSaved(entry).length === 0);
  if (unsaved.length > 0)
    return `${formFactorsText(unsaved)} is not in the project's ${FORM_FACTOR}, which has ${formFactorsText(saved)}. ${NEW_KIND}`;
  const { artifacts = [], approvalGates, skippedFacts } = await project.state();
  // The person skipped designing on the plan, which is theirs to decide.
  if (skippedFacts?.has("design_chosen") === true) return undefined;
  const designed = new Set(
    artifacts
      .filter(
        ({ kind, version, approvedVersion }) =>
          (kind === "design" && approvedVersion === version) ||
          // With approvals before a build left to Builder, a design made is enough.
          (!approvalGates.build &&
            (kind === "design" || kind === "design_option")),
      )
      .flatMap(({ formFactors = [] }) => formFactors),
  );
  const undone = named
    .flatMap(inSaved)
    .filter((choice) => !designed.has(formFactorKey(choice)));
  if (undone.length === 0) return undefined;
  return `there is no approved design for ${formFactorsText(undone)}. Run the designer for it with builder execute designer mockup, have the person approve it with builder execute designer review, then call again.`;
}
