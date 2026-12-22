import {
  FORM_FACTOR,
  formFactorsText,
  namedFormFactors,
  type FormFactorChoice,
  type NamedFormFactor,
} from "@corbits-builder/schemas/form-factor";

/** The input fields that name this one of the project's form factors, its platform only when needed. */
function fieldsFor(
  { is, platform }: FormFactorChoice,
  saved: readonly FormFactorChoice[],
) {
  const alone = saved.filter((each) => each.is === is).length === 1;
  const formFactor = `"formFactor": ${JSON.stringify(is)}`;
  return alone || platform === undefined
    ? formFactor
    : `${formFactor}, "platform": ${JSON.stringify(platform)}`;
}

/** The input fields that name each of these form factors, as a refusal offers them. */
export const fieldsText = (
  choices: readonly FormFactorChoice[],
  saved: readonly FormFactorChoice[],
) => choices.map((choice) => fieldsFor(choice, saved)).join(" or ");

/** The one of a project's form factors a call names, or why it names none or more than one. */
export function pickFormFactor<Choice extends FormFactorChoice>(
  saved: readonly Choice[],
  named: NamedFormFactor,
): { choice: Choice } | { problem: string } {
  if (saved.length === 0)
    return {
      problem: `the project has no ${FORM_FACTOR} saved. Save it first, or leave formFactor out of the input.`,
    };
  const found = namedFormFactors(saved, named);
  const [choice] = found;
  if (choice !== undefined && found.length === 1) return { choice };
  if (choice !== undefined)
    return {
      problem: `the project is for ${formFactorsText(found)}, and the call does not say which. Add ${fieldsText(found, saved)} to the input.`,
    };
  const asked = [named.formFactor, named.platform]
    .filter((each) => each !== undefined)
    .join(" on ");
  return {
    problem: `${asked} is not one of the project's form factors, ${formFactorsText(saved)}. Name one of them, ${fieldsText(saved, saved)}, or add ${asked} to the project value ${FORM_FACTOR} first.`,
  };
}
