import {
  fontSheetsOf,
  type Look,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";

// A set of design tokens does not hold these colors. Each one derives from the set's own tokens, so
// no value of the starter's kit stays beside the set.
const SET_DERIVED: Scheme = {
  "card-foreground": "var(--foreground)",
  popover: "var(--card)",
  "popover-foreground": "var(--foreground)",
  "primary-active": "color-mix(in srgb, var(--primary) 85%, black)",
  secondary: "var(--card)",
  "secondary-foreground": "var(--foreground)",
  muted: "var(--card)",
  accent: "var(--card)",
  "accent-foreground": "var(--foreground)",
  destructive: "var(--warning)",
  "destructive-foreground": "var(--warning-foreground)",
  input: "var(--muted-foreground)",
  ring: "color-mix(in srgb, var(--primary) 70%, black)",
};

const rule = (selector: string, scheme: Scheme) =>
  `${selector} {\n${Object.entries(scheme)
    .map(([name, value]) => `  --${name}: ${value};`)
    .join("\n")}\n}`;

/** The @import of each font sheet a set needs, which must lead a stylesheet to take effect. */
export const fontImports = ({ light, dark }: Look) =>
  fontSheetsOf([light, dark]).map((sheet) => `@import url("${sheet}");`);

/** A set's tokens as rules for the light, dark and system-dark schemes, after any they follow. */
export function setRules({ light, dark }: Look): string[] {
  const rules: string[] = [];
  if (Object.keys(light).length > 0)
    rules.push(rule(":root", { ...SET_DERIVED, ...light }));
  if (Object.keys(dark).length > 0) {
    const scheme = { ...SET_DERIVED, ...dark };
    rules.push(
      rule(".dark", scheme),
      `@media (prefers-color-scheme: dark) {\n${rule(":root:not(.dark):not(.light)", scheme)}\n}`,
    );
  }
  return rules;
}

// The chosen set comes after the kit's own tokens, so the cascade gives it every token it holds.
// CSS ignores an @import after any rule, so its font sheets lead the file.
export function withSet(tokens: string, look: Look) {
  return [
    ...fontImports(look),
    tokens,
    "/* The person's chosen design. */",
    ...setRules(look),
    "",
  ].join("\n");
}
