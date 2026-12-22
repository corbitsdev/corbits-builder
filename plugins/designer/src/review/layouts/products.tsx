import type { ShellKind } from "./footprint.ts";

/** One picture of a screen, in the state it was taken in. */
export type Shot = { readonly state: string; readonly src: string };

export type DesignScreen = {
  readonly name: string;
  /** What the person does here, the same words on every form factor, so a phone's screen can be set beside a watch's. */
  readonly step: string;
  readonly states: readonly Shot[];
};

/** A kind of screen the product is designed for, with a design of its own to approve. */
export type FormFactor = {
  readonly id: string;
  readonly name: string;
  readonly platform?: string;
  readonly width: number;
  readonly height: number;
  readonly shell: ShellKind;
  readonly screens: readonly DesignScreen[];
  readonly approved: boolean;
};

export type Product = {
  readonly name: string;
  readonly formFactors: readonly FormFactor[];
};

const files = import.meta.glob<string>("./shots/*.png", {
  eager: true,
  query: "?url",
  import: "default",
});

const DEFAULT = "Default";

const words = (name: string) =>
  name.charAt(0).toUpperCase() + name.slice(1).replaceAll("-", " ");

const screen = (
  file: string,
  name: string,
  step: string,
  ...states: readonly string[]
): DesignScreen => ({
  name,
  step,
  states: ["", ...states].map((state) => ({
    state: state === "" ? DEFAULT : words(state),
    src: files[`./shots/${file}${state === "" ? "" : `_${state}`}.png`] ?? "",
  })),
});

const PHONE: FormFactor = {
  id: "phone-app",
  name: "iPhone",
  platform: "ios",
  width: 390,
  height: 844,
  shell: "phone",
  approved: false,
  screens: [
    screen("phone-today", "Today", "Main screen", "empty", "complete"),
    screen("phone-history", "History", "Details"),
  ],
};

const WATCH: FormFactor = {
  id: "watch-app",
  name: "Apple Watch",
  platform: "watchos",
  width: 198,
  height: 242,
  shell: "watch",
  approved: true,
  screens: [screen("watch-log", "Log", "Main screen", "empty", "logged")],
};

const WEB: FormFactor = {
  id: "web-app",
  name: "Web",
  width: 1280,
  height: 800,
  shell: "browser",
  approved: false,
  screens: [
    screen("web-catalogue", "Catalogue", "Main screen"),
    screen("web-plant", "Plant", "Details"),
    screen("web-cart", "Cart", "Next step"),
  ],
};

const TV: FormFactor = {
  id: "tv",
  name: "TV",
  width: 1920,
  height: 1080,
  shell: "tv",
  approved: false,
  screens: [
    screen("tv-home", "Home", "Main screen"),
    screen("tv-recipe", "Recipe", "Details"),
    screen("tv-search", "Search", "Next step", "no-results", "error"),
  ],
};

const MENU_BAR: FormFactor = {
  id: "mac-menu-bar",
  name: "Menu bar",
  platform: "macos",
  width: 360,
  height: 440,
  shell: "menu-bar",
  approved: false,
  screens: [screen("menu-panel", "Panel", "Main screen", "empty", "error")],
};

const KIOSK: FormFactor = {
  id: "charging-kiosk",
  name: "Kiosk",
  width: 1080,
  height: 1920,
  shell: "kiosk",
  approved: false,
  screens: [
    screen("kiosk-welcome", "Welcome", "Start", "busy"),
    screen("kiosk-identify", "Identify", "Check in"),
    screen("kiosk-choose", "Choose", "Choose"),
    screen("kiosk-payment", "Payment", "Pay", "declined"),
    screen("kiosk-session", "Session", "Charge"),
    screen("kiosk-complete", "Complete", "Finish"),
  ],
};

const CAR: FormFactor = {
  id: "car-center-display",
  name: "Car display",
  width: 1280,
  height: 720,
  shell: "car",
  approved: true,
  screens: [
    screen("car-map", "Map", "Start", "no-match"),
    screen("car-detail", "Charger", "Choose", "busy"),
    screen("car-navigating", "Navigating", "Charge", "arrived"),
  ],
};

export const PRODUCTS = {
  A: { name: "Understory", formFactors: [WEB] },
  B: { name: "Tally", formFactors: [PHONE, WATCH] },
  C: { name: "Five screens", formFactors: [PHONE, WATCH, WEB, TV, MENU_BAR] },
  D: { name: "Night Charge", formFactors: [KIOSK, CAR] },
} as const satisfies Record<string, Product>;

export type DataSet = keyof typeof PRODUCTS;

/** A picture with everything it belongs to, for the layouts that show them all in one line. */
export type Picture = {
  readonly key: string;
  readonly formFactor: FormFactor;
  readonly screen: DesignScreen;
  readonly shot: Shot;
};

export const picturesOf = (formFactor: FormFactor): readonly Picture[] =>
  formFactor.screens.flatMap((own) => shotsOf(formFactor, own));

export const shotsOf = (
  formFactor: FormFactor,
  own: DesignScreen,
): readonly Picture[] =>
  own.states.map((shot) => ({
    key: `${formFactor.id}/${own.name}/${shot.state}`,
    formFactor,
    screen: own,
    shot,
  }));

/** "Today" for a screen's own look, "Today, empty" for another state of it. */
export const titleOf = ({ screen: { name }, shot: { state } }: Picture) =>
  state === DEFAULT ? name : `${name}, ${state.toLowerCase()}`;
