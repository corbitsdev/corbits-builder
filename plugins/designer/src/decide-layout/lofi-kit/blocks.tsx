/**
 * Lo-fi wireframe kit — Blocks (Figma 246:11).
 * Composable wireframe sections built exclusively from Marks.
 */
import {
  LofiBar,
  LofiButton,
  LofiChip,
  LofiIcon,
  LofiInput,
} from "./marks.tsx";
import styles from "./blocks.module.css";

const DEFAULT_TABLE_ROW_WIDTHS = [70, 54, 84, 62, 76, 58] as const;
const DEFAULT_FORM_LABEL_WIDTHS = [40, 56, 32] as const;
const DEFAULT_DETAIL_PAIRS = [
  { key: 40, value: 120 },
  { key: 52, value: 90 },
  { key: 36, value: 140 },
  { key: 48, value: 70 },
] as const;

export function LofiPageHeader() {
  return (
    <div
      className={styles.pageHeader}
      data-slot="lofi-page-header"
      aria-hidden="true"
    >
      <LofiBar tone="heading" width={104} />
      <LofiButton kind="primary" />
    </div>
  );
}

export type LofiListRowProps = {
  lineWidth?: number | string | undefined;
  sublineWidth?: number | string | undefined;
};

export function LofiListRow({
  lineWidth = 80,
  sublineWidth = 130,
}: LofiListRowProps) {
  return (
    <div
      className={styles.listRow}
      data-slot="lofi-list-row"
      aria-hidden="true"
    >
      <div className={styles.listRowText}>
        <LofiBar tone="line" width={lineWidth} />
        <LofiBar tone="subline" width={sublineWidth} />
      </div>
      <LofiChip kind="status" />
    </div>
  );
}

export type LofiListProps = {
  rows?: number | undefined;
};

export function LofiList({ rows = 4 }: LofiListProps) {
  return (
    <div className={styles.list} data-slot="lofi-list" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <LofiListRow key={index} />
      ))}
    </div>
  );
}

export type LofiTableProps = {
  rows?: number | undefined;
};

export function LofiTable({ rows = 6 }: LofiTableProps) {
  return (
    <div className={styles.table} data-slot="lofi-table" aria-hidden="true">
      <div className={styles.tableHeader}>
        <div className={styles.cell}>
          <LofiBar tone="label" width={40} />
        </div>
        <div className={styles.cell}>
          <LofiBar tone="label" width={28} />
        </div>
        <div className={styles.cell}>
          <LofiBar tone="label" width={30} />
        </div>
        <div className={styles.cell}>
          <LofiBar tone="label" width={26} />
        </div>
      </div>
      {Array.from({ length: rows }, (_, index) => {
        const lineWidth =
          DEFAULT_TABLE_ROW_WIDTHS[index % DEFAULT_TABLE_ROW_WIDTHS.length] ??
          64;
        return (
          <div key={index} className={styles.tableRow}>
            <div className={styles.cell}>
              <LofiBar tone="line" width={lineWidth} />
            </div>
            <div className={styles.cell}>
              <LofiBar tone="subline" width={26} />
            </div>
            <div className={styles.cell}>
              <LofiBar tone="subline" width={32} />
            </div>
            <div className={styles.cell}>
              <LofiChip kind="status" width={30} height={10} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function LofiCard() {
  return (
    <div className={styles.card} data-slot="lofi-card" aria-hidden="true">
      <LofiBar tone="line" width={50} />
      <LofiBar tone="subline" width={58} />
      <span className={styles.cardSpacer} />
      <div className={styles.cardFooter}>
        <LofiChip kind="status" width={30} height={10} />
        <LofiChip kind="action" />
      </div>
    </div>
  );
}

export type LofiCardGridProps = {
  count?: number | undefined;
};

export function LofiCardGrid({ count = 6 }: LofiCardGridProps) {
  return (
    <div
      className={styles.cardGrid}
      data-slot="lofi-card-grid"
      aria-hidden="true"
    >
      {Array.from({ length: count }, (_, index) => (
        <LofiCard key={index} />
      ))}
    </div>
  );
}

export type LofiStatsRowProps = {
  count?: number | undefined;
};

export function LofiStatsRow({ count = 3 }: LofiStatsRowProps) {
  return (
    <div
      className={styles.statsRow}
      data-slot="lofi-stats-row"
      aria-hidden="true"
    >
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={styles.stat}>
          <LofiBar tone="subline" width={30} />
          <LofiBar tone="heading" width={40} />
        </div>
      ))}
    </div>
  );
}

export function LofiFilterBar() {
  return (
    <div
      className={styles.filterBar}
      data-slot="lofi-filter-bar"
      aria-hidden="true"
    >
      <div className={styles.filterTabs}>
        <LofiChip kind="tab" />
        <LofiChip kind="status" width={30} />
        <LofiChip kind="status" width={30} />
      </div>
      <LofiInput width={80} />
    </div>
  );
}

export type LofiFormProps = {
  fields?: number | undefined;
};

export function LofiForm({ fields = 3 }: LofiFormProps) {
  return (
    <div className={styles.form} data-slot="lofi-form" aria-hidden="true">
      {Array.from({ length: fields }, (_, index) => {
        const labelWidth =
          DEFAULT_FORM_LABEL_WIDTHS[index % DEFAULT_FORM_LABEL_WIDTHS.length] ??
          40;
        return (
          <div key={index} className={styles.field}>
            <LofiBar tone="label" width={labelWidth} />
            <LofiInput width="100%" height={18} />
          </div>
        );
      })}
      <LofiButton kind="primary" />
    </div>
  );
}

export function LofiDetail() {
  return (
    <div className={styles.detail} data-slot="lofi-detail" aria-hidden="true">
      {DEFAULT_DETAIL_PAIRS.map((pair, index) => (
        <div key={index} className={styles.detailPair}>
          <span className={styles.detailKey}>
            <LofiBar tone="label" width={pair.key} />
          </span>
          <LofiBar tone="line" width={pair.value} />
        </div>
      ))}
    </div>
  );
}

export function LofiEmptyState() {
  return (
    <div
      className={styles.emptyState}
      data-slot="lofi-empty-state"
      aria-hidden="true"
    >
      <LofiIcon size={24} />
      <LofiBar tone="line" width={90} />
      <LofiBar tone="subline" width={130} />
      <LofiButton kind="secondary" />
    </div>
  );
}
