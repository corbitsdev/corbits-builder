import { LofiBar, LofiButton, LofiChip } from "./marks.tsx";
import styles from "./blocks.module.css";

export type LofiListRowProps = {
  lineWidth?: number | string | undefined;
  sublineWidth?: number | string | undefined;
};

export type LofiListProps = {
  rows?: number | undefined;
};

export type LofiTableProps = {
  rows?: number | undefined;
};

export type LofiCardGridProps = {
  count?: number | undefined;
};

const DEFAULT_TABLE_ROW_WIDTHS = [70, 54, 84, 62, 76, 58] as const;

/** The table's line widths, row by row, repeating the drawn widths past the sixth row. */
function rowWidths(rows: number): readonly number[] {
  const repeats = Math.ceil(rows / DEFAULT_TABLE_ROW_WIDTHS.length);
  return Array.from({ length: repeats }, () => DEFAULT_TABLE_ROW_WIDTHS)
    .flat()
    .slice(0, rows);
}

export function LofiPageHeader() {
  return (
    <div className={styles.pageHeader} data-slot="lofi-page-header">
      <LofiBar tone="heading" width={104} />
      <LofiButton kind="primary" />
    </div>
  );
}

export function LofiListRow({
  lineWidth = 80,
  sublineWidth = 130,
}: LofiListRowProps) {
  return (
    <div className={styles.listRow} data-slot="lofi-list-row">
      <div className={styles.listRowText}>
        <LofiBar tone="line" width={lineWidth} />
        <LofiBar tone="subline" width={sublineWidth} />
      </div>
      <LofiChip kind="status" />
    </div>
  );
}

export function LofiList({ rows = 4 }: LofiListProps) {
  return (
    <div className={styles.list} data-slot="lofi-list">
      {Array.from({ length: rows }, (_, index) => (
        <LofiListRow key={index} />
      ))}
    </div>
  );
}

export function LofiTable({ rows = 6 }: LofiTableProps) {
  return (
    <div className={styles.table} data-slot="lofi-table">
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
      {rowWidths(rows).map((lineWidth, index) => (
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
      ))}
    </div>
  );
}

export function LofiCard() {
  return (
    <div className={styles.card} data-slot="lofi-card">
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

export function LofiCardGrid({ count = 6 }: LofiCardGridProps) {
  return (
    <div className={styles.cardGrid} data-slot="lofi-card-grid">
      {Array.from({ length: count }, (_, index) => (
        <LofiCard key={index} />
      ))}
    </div>
  );
}
