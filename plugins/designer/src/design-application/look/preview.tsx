import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import type { DesignNotes, Look } from "@corbits-builder/schemas/theme-tokens";
import { text } from "../text.ts";
import { pageInQuickDesign } from "./sample-page.ts";

export function Preview({
  sample,
  look,
  home,
  classes,
}: {
  sample: string;
  look: Look;
  home?: DesignNotes["home"] | undefined;
  classes: Readonly<Record<string, string>>;
}) {
  return (
    <span className={classes.preview} inert>
      <span className={classes.page}>
        <PageFrame
          title={text.sample.step.mark}
          html={pageInQuickDesign(sample, { look, home })}
        />
      </span>
    </span>
  );
}
