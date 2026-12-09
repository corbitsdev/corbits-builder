import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
/**
 * The layout questions before mockups, over the page: how people move between sections and how
 * lists of records are shown, each only when the app's outline makes it worth asking, with the
 * layout recommended for the app. Settles to one line once answered.
 */
import { Button } from "@corbits/react-ui";

import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import { ScreenSettled } from "@corbits-builder/plugin-ui/screen-card";
import type { Advice, Recommended } from "./advise.ts";
import { answerOf, chosen, recordsNavigation, text } from "./definition.ts";
import { LayoutQuestion, type LayoutOption } from "./layout-question.tsx";
import {
  LofiCardsScreen,
  LofiSidebarListScreen,
  LofiTableScreen,
  LofiTopBarListScreen,
  type LofiNavigation,
} from "./lofi-kit/index.tsx";
import type { Input, Output, RecordsLayout } from "./schema.ts";
import styles from "./view.module.css";

type Props = ScreenViewProps<typeof Input.infer, typeof Output.infer, Advice>;

const NAVIGATION_OPTIONS: readonly LayoutOption<LofiNavigation>[] = [
  {
    id: "sidebar",
    ...text.navigation.options.sidebar,
    diagram: <LofiSidebarListScreen />,
  },
  {
    id: "top-bar",
    ...text.navigation.options["top-bar"],
    diagram: <LofiTopBarListScreen />,
  },
];

const wordsFor = (ask: string) => ({
  label: ask,
  recommended: text.recommended,
});

function recordsOptions(
  navigation: LofiNavigation,
): readonly LayoutOption<RecordsLayout>[] {
  return [
    {
      id: "table",
      ...text.records.options.table,
      diagram: <LofiTableScreen navigation={navigation} />,
    },
    {
      id: "cards",
      ...text.records.options.cards,
      diagram: <LofiCardsScreen navigation={navigation} />,
    },
  ];
}

function recommendation<Id extends string>({
  id,
  reason,
}: Recommended<Id, keyof typeof text.reasons>) {
  return { id, reason: text.reasons[reason] };
}

export function DecideLayout({
  prepared: { data: asked },
  draft,
  setDraft,
  submit,
  submitting,
  answer,
}: Props) {
  if (answer !== undefined)
    return <ScreenSettled asked={text.asked} answer={chosen(answer)} />;
  const ready = answerOf(asked, draft);
  let note: string | undefined;
  if (ready === undefined) note = text.missing;
  let label = text.use;
  if (submitting) label = text.saving;
  return (
    <section
      className={styles.page}
      data-slot="decide-layout"
      aria-label={text.title}
    >
      <header className={styles.head}>
        <h2 className={styles.heading}>{text.title}</h2>
        <p className={styles.hint}>{text.hint}</p>
      </header>
      <div className={styles.questions}>
        {asked.navigation !== null && (
          <div className={styles.question}>
            <p className={styles.ask}>{text.navigation.ask}</p>
            <LayoutQuestion
              words={wordsFor(text.navigation.ask)}
              options={NAVIGATION_OPTIONS}
              selectedId={draft.navigation ?? null}
              recommended={recommendation(asked.navigation)}
              onSelect={(navigation) => setDraft({ navigation })}
            />
          </div>
        )}
        {asked.records !== null && (
          <div className={styles.question}>
            <p className={styles.ask}>{text.records.ask}</p>
            <LayoutQuestion
              words={wordsFor(text.records.ask)}
              options={recordsOptions(recordsNavigation(asked, draft))}
              selectedId={draft.records ?? null}
              recommended={recommendation(asked.records)}
              onSelect={(records) => setDraft({ records })}
            />
          </div>
        )}
      </div>
      {/* The host draws the button where Send stands; the note stays under the questions. */}
      <ScreenActions note={note}>
        <Button
          type="button"
          size="sm"
          disabled={ready === undefined}
          onClick={() => {
            if (ready !== undefined) void submit(ready);
          }}
        >
          {label}
        </Button>
      </ScreenActions>
    </section>
  );
}

export default DecideLayout;
