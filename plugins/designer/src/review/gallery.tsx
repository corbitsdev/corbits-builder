import {
  Fragment,
  type ComponentType,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "@corbits/react-ui";
import { Monitor } from "lucide-react";
import { deviceProps, TileDevice } from "@corbits-builder/plugin-ui/device";
import { ChoiceSegments } from "@corbits-builder/plugin-ui/choice-segments";
import { usePageScroll } from "@corbits-builder/plugin-ui/page";
import {
  factorOfShot,
  measurementsText,
} from "@corbits-builder/plugin-ui/form-factors";
import type {
  DesignFormFactor,
  FormFactorSize,
} from "@corbits-builder/schemas/artifact";
import { StepHeading } from "../step-heading.tsx";
import { text } from "./definition.ts";
import grid from "./grid.module.css";
import {
  type FormFactors,
  hashOf,
  screenOf,
  stateOf,
  screensOf,
} from "./shots.ts";

type Pictures = {
  fileUrl: string;
  shots: readonly string[];
  formFactors: FormFactors;
  failed: ReadonlySet<string>;
  onOpen: (hash: string) => void;
  onFail: (shot: string) => void;
};

/** Every screen's pictures under its name. */
function Screens({
  fileUrl,
  shots,
  formFactors,
  failed,
  onOpen,
  onFail,
  frame: Frame = Fragment,
}: Pictures & {
  frame?: ComponentType<{ children: ReactNode }>;
}) {
  return screensOf(shots).map(([key, states]) => (
    <section key={key} className={grid.screen}>
      <h3 className={grid.screenName}>
        {screenOf(states[0] ?? key, formFactors)}
        <span className={grid.count}>{text.states(states.length)}</span>
      </h3>
      <ul className={grid.tiles}>
        {states.map((shot) => (
          <li key={shot}>
            <button
              type="button"
              className={grid.tile}
              onClick={() => onOpen(hashOf(shot))}
            >
              <Frame>
                {failed.has(shot) ? (
                  <span className={grid.tileFallback} aria-hidden="true">
                    <Monitor size={20} />
                  </span>
                ) : (
                  <img
                    src={fileUrl + shot}
                    alt=""
                    loading="lazy"
                    onError={() => onFail(shot)}
                  />
                )}
              </Frame>
              <span className={grid.tileName}>{stateOf(shot)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  ));
}

/** A form factor's sizes, as a quiet line of text. */
function Sizes({ sizes }: { sizes: readonly FormFactorSize[] }) {
  return (
    <span className={grid.sizes}>{sizes.map(measurementsText).join(", ")}</span>
  );
}

/** The one row over the screens: whose they are, and at what size. */
function Controls({
  factors,
  active,
  onActive,
}: {
  factors: readonly DesignFormFactor[];
  active: DesignFormFactor;
  onActive: (key: string) => void;
}) {
  return (
    <div className={grid.controls} data-slot="review-controls">
      {factors.length > 1 ? (
        <div className={grid.segments}>
          <ChoiceSegments
            label={text.formFactors}
            options={factors.map(({ key, label }) => ({ id: key, label }))}
            choice={active.key}
            onChoose={onActive}
          />
        </div>
      ) : (
        <span className={grid.factorName}>{active.label}</span>
      )}
      <Sizes sizes={active.sizes} />
    </div>
  );
}

/**
 * Every screen, one form factor at a time when the design was made for some, each picture whole on
 * the device of the first size. The parent keeps the scroll position and the form factor shown for Back.
 */
export function Gallery({
  scrollRef,
  tab,
  onTab,
  ...pictures
}: Pictures & {
  scrollRef: RefObject<number>;
  tab: string | undefined;
  onTab: (key: string) => void;
}) {
  usePageScroll(scrollRef);
  const { formFactors = [] } = pictures;
  const active = formFactors.find(({ key }) => key === tab) ?? formFactors[0];
  const [size] = active?.sizes ?? [];
  const shots = active
    ? pictures.shots.filter((shot) => factorOfShot([active], shot))
    : pictures.shots;
  return (
    <div className={grid.gallery} data-slot="review-grid">
      <StepHeading
        title={text.title}
        intro={formFactors.length > 1 ? text.introEach : text.intro}
      />
      {active === undefined || size === undefined ? (
        <Screens {...pictures} />
      ) : (
        <section
          className={grid.formFactor}
          data-slot="review-form-factor"
          aria-label={active.label}
          {...deviceProps(active, size)}
        >
          <Controls factors={formFactors} active={active} onActive={onTab} />
          {shots.length === 0 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => pictures.onOpen(`#/${active.key}__`)}
            >
              {text.openFormFactor(active.label)}
            </Button>
          )}
          <Screens {...pictures} shots={shots} frame={TileDevice} />
        </section>
      )}
    </div>
  );
}
