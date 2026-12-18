import { MenuItem, MenuSeparator } from "@corbits/react-ui/ui/menu";
import { Check, ChevronDown } from "lucide-react";
import { MenuItemLabel, uiIconClass } from "../../../components/primitives.tsx";
import { wording } from "../../../config.ts";
import type { PaneBarGroup } from "../pane-bar.tsx";

export function versionGroup({
  versions,
  viewing,
  pending,
  canCompare,
  onView,
  onComparePrevious,
}: {
  versions: readonly { version: number }[];
  viewing: number;
  pending: boolean;
  /** False when no older version can be read for this one. */
  canCompare: boolean;
  onView: (version: number) => void;
  onComparePrevious: () => void;
}): PaneBarGroup {
  if (versions.length < 2 && !canCompare) return [];
  const ordered = [...versions].sort(
    (left, right) => right.version - left.version,
  );
  return [
    {
      id: "version",
      label: wording.versions.menu(viewing),
      text: `v${String(viewing)}`,
      icon: <ChevronDown className={uiIconClass} aria-hidden="true" />,
      disabled: pending,
      menu: (
        <>
          {ordered.map((item) => (
            <MenuItem key={item.version} onSelect={() => onView(item.version)}>
              <MenuItemLabel>
                v{String(item.version)}
                {item.version === viewing ? (
                  <Check
                    className={uiIconClass}
                    aria-label={wording.shownMark}
                  />
                ) : null}
              </MenuItemLabel>
            </MenuItem>
          ))}
          {canCompare ? (
            <>
              {ordered.length > 0 ? <MenuSeparator /> : null}
              <MenuItem onSelect={onComparePrevious}>
                {wording.versions.comparePrevious}
              </MenuItem>
            </>
          ) : null}
        </>
      ),
    },
  ];
}
