import { type } from "arktype";

/** The project value that says which kinds of screen the product is for. */
export const FORM_FACTOR = "design.form-factor";

/** One kind of screen a product is for: a form factor, with the platform when one is named. */
export const FormFactorChoice = type({
  "+": "delete",
  is: "string > 0",
  "platform?": "string > 0",
  // Which of the form factor's sizes it is designed and pictured at first. Not part of what tells one
  // design from another: one design serves every size.
  "size?": "string > 0",
});
export type FormFactorChoice = typeof FormFactorChoice.infer;

/** The kinds of screen a product or a piece of work is for, as a model writes them. */
export const FormFactorChoices = FormFactorChoice.onUndeclaredKey("reject")
  .array()
  .atLeastLength(1);

/**
 * What tells one design of a project from another: its form factor and its platform, such as
 * phone-app/ios. Form factor names are slugs, so the slash is never part of one.
 */
export const formFactorKey = ({ is, platform }: FormFactorChoice) =>
  platform === undefined ? is : `${is}/${platform}`;

export function formFactorOf(key: string): FormFactorChoice {
  const [is = key, platform] = key.split("/");
  return { is, ...(platform === undefined ? {} : { platform }) };
}

/** A form factor's key as a sentence names it, such as phone-app on ios. */
export const formFactorText = (key: string) => key.replace("/", " on ");

export const formFactorsText = (choices: readonly FormFactorChoice[]) =>
  choices.map((choice) => formFactorText(formFactorKey(choice))).join(" and ");

// Platforms people write with capitals of their own.
const NAMES = new Map([
  ["ios", "iOS"],
  ["ipados", "iPadOS"],
  ["macos", "macOS"],
]);

const spoken = (slug: string) => {
  const words = slug.replaceAll("-", " ");
  return NAMES.get(slug) ?? words.charAt(0).toUpperCase() + words.slice(1);
};

/** A form factor's key as the person reads it, such as Phone app (iOS). */
export function formFactorLabel(key: string): string {
  const { is, platform } = formFactorOf(key);
  return platform === undefined
    ? spoken(is)
    : `${spoken(is)} (${spoken(platform)})`;
}

const suffixOf = (keys: readonly string[]) =>
  ` — ${keys.map(formFactorLabel).join(", ")}`;

/**
 * The name the person knows a design by, without the form factors Builder put after it. It is what
 * a later version is matched by, so the coordinator can give the design either name.
 */
export function bareTitle(title: string, keys: readonly string[]): string {
  const suffix = suffixOf(keys);
  return keys.length > 0 && title.endsWith(suffix)
    ? title.slice(0, -suffix.length)
    : title;
}

/** A design's title that says which form factors it is for, as it came when it says so already. */
export function designTitle(title: string, keys: readonly string[]): string {
  const said = title.toLowerCase();
  const names = keys.flatMap((key) => {
    const { is, platform } = formFactorOf(key);
    return [is.replaceAll("-", " "), ...(platform ? [platform] : [])];
  });
  return names.every((name) => said.includes(name.toLowerCase()))
    ? title
    : title + suffixOf(keys);
}

/** The form factors a project's saved value lists, each once; none when it lists none. */
export function savedFormFactors(value: unknown): FormFactorChoice[] {
  const saved = FormFactorChoice.array()(value);
  if (saved instanceof type.errors) return [];
  return [
    ...new Map(saved.map((choice) => [formFactorKey(choice), choice])).values(),
  ];
}

/** Which form factor a call or a plan step names in its input. */
export const NamedFormFactor = type({
  "+": "delete",
  "formFactor?": "string",
  "platform?": "string",
});
export type NamedFormFactor = typeof NamedFormFactor.infer;

/** The form factors an input names: each one listed when it names none, or several platforms of one. */
export const namedFormFactors = <Choice extends FormFactorChoice>(
  saved: readonly Choice[],
  { formFactor, platform }: NamedFormFactor,
): Choice[] =>
  saved.filter(
    (choice) =>
      (formFactor === undefined || choice.is === formFactor) &&
      (platform === undefined || choice.platform === platform),
  );
