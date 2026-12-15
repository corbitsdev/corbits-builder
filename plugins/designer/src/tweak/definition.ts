import { defineIntent } from "@corbits-builder/plugin";
import { quickDesignById } from "../design-application/quick-designs.ts";
import { Input, type Tweaks } from "./schema.ts";
import { tweakedTokens } from "./tokens.ts";

export const text = {
  open: "Change the look",
  panel: "Change the look",
  colorsSection: "Theme & colors",
  shapeSection: "Shape & type",
  look: "Quick design",
  ownLook: "This design's own",
  primary: "Main color",
  background: "Background",
  radius: "Corners",
  font: "Font",
  fonts: {
    current: "This design's own",
    system: "System",
    serif: "Serif",
    rounded: "Rounded",
    mono: "Monospace",
  } as Readonly<Record<string, string>>,
  density: "Spacing",
  densities: {
    compact: "Compact",
    regular: "Regular",
    roomy: "Roomy",
  } as Readonly<Record<string, string>>,
  cancel: "Cancel changes",
  apply: "Apply changes",
};

// What the coordinator reads of each change, in the order the panel shows them.
function changed(tweaks: Tweaks): string[] {
  const said: string[] = [];
  const look =
    tweaks.look === undefined ? undefined : quickDesignById(tweaks.look);
  if (look !== undefined) said.push(`the ${look.name} quick design`);
  if (tweaks.primary !== undefined) said.push(`main color ${tweaks.primary}`);
  if (tweaks.background !== undefined)
    said.push(`background ${tweaks.background}`);
  if (tweaks.radius !== undefined)
    said.push(`corners ${String(tweaks.radius)}rem`);
  if (tweaks.font !== undefined) said.push(`${tweaks.font} font`);
  if (tweaks.density !== undefined) said.push(`${tweaks.density} spacing`);
  return said;
}

export default defineIntent({
  says: "The person changed the look of a design.",
  input: Input,
  describe: {
    fields: {
      design: { about: "The id of the saved design or design option." },
      reset: { about: "true takes all of the person's changes out." },
      look: {
        about:
          "The quick design whose colors, fonts and corners go over the design.",
      },
      primary: { about: "The color of buttons and links, as #rrggbb." },
      background: { about: "The page color, as #rrggbb." },
      radius: { about: "The corner radius, in rem." },
      font: { about: "The font for headings and text." },
      density: { about: "How much room the design leaves between things." },
    },
  },
  writes: [],
  // The person sees the change at once; the coordinator reads of it at its next turn.
  wakes: false,
  run: (_project, { design, reset, ...change }) => ({
    saves: [],
    folder: {
      of: design,
      edit: {
        "tokens.css": (css) => {
          if (css === undefined)
            throw new Error("This design has no tokens.css to change.");
          return tweakedTokens(css, reset === true ? "reset" : change).css;
        },
      },
    },
    note:
      reset === true
        ? `The person took their own changes out of the look of design ${design}. Builder saved it as the design's next version.`
        : `The person changed the look of design ${design} themselves: ${changed(change).join(", ")}. Builder saved it as the design's next version, with their changes marked at the start and end of its tokens.css. Keep them when the design changes.`,
  }),
});
