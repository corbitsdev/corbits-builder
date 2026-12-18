import { Input } from "@corbits/react-ui";
import { Tooltip } from "@corbits-builder/plugin-ui/tooltip";
import { Search, X } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { wording } from "../../../config.ts";
import type {
  ProviderPickerChoice,
  ProviderPickerGroup,
} from "./add-provider-dialog.types.ts";
import { ProviderMark } from "./provider-logos.tsx";
import styles from "./custom-providers.module.css";
import { uiIconClass } from "../../../components/primitives.tsx";

export type { ProviderPickerChoice };

const copy = wording.providers;

const GROUP_ORDER: readonly ProviderPickerGroup[] = [
  "login",
  "api_key",
  "gateway",
];

const STEP: Partial<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

function nextPickerIndex(
  key: string,
  index: number,
  length: number,
): number | undefined {
  const step = STEP[key];
  if (key === "Home") return 0;
  if (key === "End") return length - 1;
  if (step !== undefined) return (index + step + length) % length;
  return undefined;
}

function matchesQuery(provider: ProviderPickerChoice, query: string): boolean {
  if (query.length === 0) return true;
  const needle = query.toLowerCase();
  return (
    provider.label.toLowerCase().includes(needle) ||
    provider.hint.toLowerCase().includes(needle) ||
    provider.id.toLowerCase().includes(needle)
  );
}

function PickerTile({
  provider,
  checked,
  tabbable,
  disabled,
  layout,
  setRef,
  onChoose,
  onKeyDown,
}: {
  provider: ProviderPickerChoice;
  checked: boolean;
  tabbable: boolean;
  disabled: boolean;
  layout: "cards" | "apis";
  setRef: (element: HTMLButtonElement | null) => void;
  onChoose: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
}) {
  const card = (
    <button
      ref={setRef}
      type="button"
      role="radio"
      aria-checked={checked}
      tabIndex={tabbable ? 0 : -1}
      disabled={disabled}
      title={layout === "cards" && !provider.tip ? provider.hint : undefined}
      className={layout === "cards" ? styles.compactTile : styles.card}
      onClick={onChoose}
      onKeyDown={onKeyDown}
    >
      <span className={styles.cardHead}>
        <ProviderMark providerId={provider.id} />
        <span className={styles.tileLabel}>{provider.label}</span>
      </span>
      {layout === "apis" ? (
        <span className={styles.hint}>{provider.hint}</span>
      ) : null}
    </button>
  );

  return provider.tip ? <Tooltip label={provider.tip}>{card}</Tooltip> : card;
}

function SearchField({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className={styles.searchWrap}>
      <Search aria-hidden="true" className={styles.searchIcon} />
      <Input
        type="search"
        value={value}
        disabled={disabled}
        placeholder={copy.searchPlaceholder}
        aria-label={copy.searchPlaceholder}
        className={styles.searchInput}
        onChange={(event) => onChange(event.target.value)}
      />
      {value.length > 0 ? (
        <button
          type="button"
          className={styles.searchClear}
          aria-label={copy.clearSearch}
          disabled={disabled}
          onClick={() => onChange("")}
        >
          <X aria-hidden="true" className={uiIconClass} />
        </button>
      ) : null}
    </div>
  );
}

type IndexedChoice = { provider: ProviderPickerChoice; index: number };

function PickerSections({
  indexed,
  layout,
  labelledBy,
  renderTile,
}: {
  indexed: readonly IndexedChoice[];
  layout: "cards" | "apis";
  labelledBy: string;
  renderTile: (entry: IndexedChoice) => React.ReactNode;
}) {
  const hasGroups =
    layout === "cards" &&
    indexed.some((entry) => entry.provider.group !== undefined);
  const sections = hasGroups
    ? GROUP_ORDER.map((group) => ({
        group,
        label: copy.pickerGroups[group],
        items: indexed.filter((entry) => entry.provider.group === group),
      })).filter((section) => section.items.length > 0)
    : [];

  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      className={styles.pickerWrap}
      data-slot="provider-picker"
      data-layout={layout}
    >
      {hasGroups ? (
        sections.map((section) => (
          <div
            key={section.group}
            className={styles.pickerGroup}
            data-group={section.group}
          >
            <p className={styles.pickerGroupLabel}>{section.label}</p>
            <div className={styles.picker} data-layout="cards">
              {section.items.map(renderTile)}
            </div>
          </div>
        ))
      ) : (
        <div className={styles.picker} data-layout={layout}>
          {indexed.map(renderTile)}
        </div>
      )}
    </div>
  );
}

/**
 * One tile per choice, as a radio group: arrow keys move through it, Tab leaves the group.
 * Grouped card pickers separate Subscriptions, API Key Providers, and Self-Hosted & Gateways.
 */
export function ProviderPicker({
  providers,
  chosenId,
  disabled,
  labelledBy,
  layout = "cards",
  searchable = false,
  onChoose,
}: {
  providers: readonly ProviderPickerChoice[];
  chosenId: string | undefined;
  disabled: boolean;
  labelledBy: string;
  layout?: "cards" | "apis";
  searchable?: boolean;
  onChoose: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const trimmed = searchable ? query.trim() : "";
  const visible = providers.filter((provider) =>
    matchesQuery(provider, trimmed),
  );
  const chosenVisible = visible.some((provider) => provider.id === chosenId);

  const move = (event: KeyboardEvent, index: number) => {
    const target = nextPickerIndex(event.key, index, visible.length);
    const provider = target === undefined ? undefined : visible[target];
    if (target === undefined || !provider) return;
    event.preventDefault();
    // Choosing a card can leave the picker for its key step, so arrows only move focus there.
    if (layout === "apis") onChoose(provider.id);
    cards.current[target]?.focus();
  };

  const indexed = visible.map((provider, index) => ({ provider, index }));

  return (
    <div className={styles.pickerRoot}>
      {searchable ? (
        <SearchField value={query} disabled={disabled} onChange={setQuery} />
      ) : null}
      {visible.length === 0 ? (
        <p className={styles.pickerEmpty}>{copy.searchEmpty(trimmed)}</p>
      ) : (
        <PickerSections
          indexed={indexed}
          layout={layout}
          labelledBy={labelledBy}
          renderTile={({ provider, index }) => {
            const checked = provider.id === chosenId;
            return (
              <PickerTile
                key={provider.id}
                provider={provider}
                checked={checked}
                tabbable={chosenVisible ? checked : index === 0}
                disabled={disabled}
                layout={layout}
                setRef={(element) => {
                  cards.current[index] = element;
                }}
                onChoose={() => onChoose(provider.id)}
                onKeyDown={(event) => move(event, index)}
              />
            );
          }}
        />
      )}
    </div>
  );
}
