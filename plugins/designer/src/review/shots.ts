import { factorOfShot, spoken } from "@corbits-builder/plugin-ui/form-factors";
import type {
  DesignFormFactor,
  FilesAddress,
} from "@corbits-builder/schemas/artifact";
import { text } from "./definition.ts";

/** A design's form factors, as Builder recorded them; a design made without any has none. */
export type FormFactors = readonly DesignFormFactor[] | undefined;

export const routeOf = (shot: string) =>
  shot.slice(".shots/".length, -".png".length);

export const hashOf = (shot: string) => `#/${routeOf(shot)}`;

const screenKeyOf = (shot: string) => routeOf(shot).replace(/\/.*$/, "");

/** A screen's own name, without the form factor its picture's path starts with. */
export const screenOf = (shot: string, formFactors: FormFactors) =>
  spoken(
    (factorOfShot(formFactors, shot)?.route ?? routeOf(shot)).split("/")[0] ??
      "",
  );

export const stateOf = (shot: string) => {
  const route = routeOf(shot);
  const slash = route.indexOf("/");
  return slash === -1 ? text.defaultState : spoken(route.slice(slash + 1));
};

export const nameOf = (shot: string, formFactors: FormFactors) => {
  const screen = screenOf(shot, formFactors);
  const state = stateOf(shot);
  const name =
    state === text.defaultState ? screen : text.enlarged(screen, state);
  const at = factorOfShot(formFactors, shot);
  return at === undefined ? name : text.onFormFactor(name, at.factor.label);
};

export const screensOf = (shots: readonly string[]) => [
  ...Map.groupBy(shots, screenKeyOf),
];

/** The picture to open at once: a lone one, unless a form factor would then go unseen. */
function loneShot(
  shots: readonly string[] | undefined,
  formFactors: FormFactors,
) {
  const [lone, second] = shots ?? [];
  if (lone === undefined || second !== undefined) return undefined;
  return (formFactors?.every((factor) => factorOfShot([factor], lone)) ?? true)
    ? lone
    : undefined;
}

/** What the route in `hash` opens, at which of its sizes; the overview when it opens nothing. */
export function openedAt(
  files: FilesAddress,
  hash: string,
  sizeShown: number,
  failed: ReadonlySet<string>,
) {
  const { formFactors, shots: listed = [] } = files;
  const onlyShot = loneShot(listed, formFactors);
  const route = onlyShot === undefined ? hash : hashOf(onlyShot);
  const opened = listed.find((shot) => hashOf(shot) === route);
  const picture =
    opened === undefined || failed.has(opened) ? undefined : opened;
  const hasGrid =
    onlyShot === undefined &&
    (formFactors !== undefined || listed.some((shot) => !failed.has(shot)));
  // Pictures are taken at a form factor's first size, so comments are pinned at that one.
  const at = factorOfShot(formFactors, route.slice("#/".length));
  const sizes = at?.factor.sizes ?? [];
  const [firstSize] = sizes;
  const size = sizes[sizeShown] ?? firstSize;
  return {
    listed,
    route,
    opened,
    picture,
    at,
    sizes,
    firstSize,
    size,
    device: at && size && { factor: at.factor, size },
    /** The picture, when it shows what is opened at the size it is opened at. */
    pictured: size === firstSize ? picture : undefined,
    hasGrid,
    inGrid: hasGrid && route === "",
  };
}
