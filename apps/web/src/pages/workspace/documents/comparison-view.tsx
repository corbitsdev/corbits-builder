import { Button } from "@corbits/react-ui";
import { X } from "lucide-react";
import { useState } from "react";
import { wording } from "../../../config.ts";
import { Markdown } from "@corbits-builder/plugin-ui/markdown";
import { markChanges } from "../../../lib/revisions.ts";
import { DiffPane } from "./diff-pane.tsx";
import styles from "./comparison-view.module.css";
import { uiIconClass } from "../../../components/primitives.tsx";

export function ComparisonView({
  before,
  after,
  beforeVersion,
  afterVersion,
  prose,
  images,
  onClose,
}: {
  before: string;
  after: string;
  beforeVersion: number;
  afterVersion: number;
  prose: boolean;
  images?: ReadonlyMap<string, string> | undefined;
  onClose: () => void;
}) {
  const [lines, setLines] = useState(!prose);
  const older = Math.min(beforeVersion, afterVersion);
  const newer = Math.max(beforeVersion, afterVersion);
  const olderText = beforeVersion <= afterVersion ? before : after;
  const newerText = beforeVersion <= afterVersion ? after : before;
  return (
    <div className={styles.comparison} data-slot="comparison-view">
      <p className={styles.chip}>
        {wording.versions.comparing(older, newer)}
        <button
          type="button"
          aria-label={wording.versions.stopComparing}
          onClick={onClose}
        >
          <X className={uiIconClass} aria-hidden="true" />
        </button>
      </p>
      {prose ? (
        <div
          className={styles.modes}
          role="group"
          aria-label={wording.versions.style}
        >
          <Button
            size="sm"
            variant={lines ? "ghost" : "secondary"}
            aria-pressed={!lines}
            onClick={() => setLines(false)}
          >
            {wording.versions.inline}
          </Button>
          <Button
            size="sm"
            variant={lines ? "secondary" : "ghost"}
            aria-pressed={lines}
            onClick={() => setLines(true)}
          >
            {wording.versions.lines}
          </Button>
        </div>
      ) : null}
      {prose && !lines ? (
        <div aria-label={wording.versions.trackedChanges}>
          <Markdown
            source={markChanges(olderText, newerText)}
            {...(images === undefined ? {} : { images })}
          />
        </div>
      ) : (
        <DiffPane
          before={olderText}
          after={newerText}
          beforeVersion={older}
          afterVersion={newer}
          hideRange
        />
      )}
    </div>
  );
}
