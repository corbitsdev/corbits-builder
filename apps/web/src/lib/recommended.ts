// An agent marks the option it would pick at the end of its label.
const RECOMMENDED = /\s*\(recommended\)\s*$/i;

export const isRecommended = (label: string) => RECOMMENDED.test(label);

/** The label without the agent's mark, for where the mark is drawn apart from it. */
export function shownLabel(label: string): string {
  return label.replace(RECOMMENDED, "");
}
