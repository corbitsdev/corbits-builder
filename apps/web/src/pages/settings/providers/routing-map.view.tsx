import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { wording } from "../../../config.ts";
import {
  Banner,
  QuietSelect,
  QuietState,
} from "../../../components/ui/components.jsx";
import { ProviderLogo } from "./provider-logos.tsx";
import type {
  ActiveModelSummary,
  RoutingTierItem,
} from "./providers.types.ts";
import styles from "./routing-map.module.css";

const copy = wording.providers;

type ProviderTarget = {
  id: string;
  label: string;
  count: number;
};

type CurveGeometry = {
  routeId: string;
  providerId: string;
  d: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

function uniqueProviders(
  routes: readonly RoutingTierItem[],
): ProviderTarget[] {
  const byId = new Map<string, ProviderTarget>();
  for (const route of routes) {
    const existing = byId.get(route.providerId);
    if (existing) {
      existing.count += 1;
    } else {
      byId.set(route.providerId, {
        id: route.providerId,
        label: route.providerLabel,
        count: 1,
      });
    }
  }
  return [...byId.values()];
}

function tierSubtitle(route: RoutingTierItem): string {
  if (route.roles.length === 0) return route.tierLabel;
  return `${route.tierLabel} · ${route.roles.join(", ")}`;
}

function RoutingHeader({ model }: { model: ActiveModelSummary }) {
  const canPick =
    model.options.length > 1 ||
    (model.options.length > 0 && model.activeId === null);

  return (
    <div className={styles.header}>
      <div className={styles.headerMeta}>
        <span className={styles.headerTitle}>{copy.activeModel}</span>
        {model.activeHint ? (
          <span className={styles.headerHint}>{model.activeHint}</span>
        ) : null}
      </div>
      <div className={styles.headerControl}>
        {canPick ? (
          <QuietSelect
            id="active-model-profile"
            aria-label={copy.activeProfile}
            value={model.activeId ?? ""}
            onChange={(event) => model.onSelect(event.target.value)}
          >
            {model.activeId === null ? (
              <option value="" disabled>
                {copy.chooseProfile}
              </option>
            ) : null}
            {model.options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </QuietSelect>
        ) : model.activeLabel === null ? null : (
          <QuietState tone="success">{model.activeLabel}</QuietState>
        )}
      </div>
    </div>
  );
}

function useRoutingCurves(
  routes: readonly RoutingTierItem[],
  gridRef: React.RefObject<HTMLDivElement | null>,
  leftRefs: React.MutableRefObject<Record<string, HTMLButtonElement | null>>,
  rightRefs: React.MutableRefObject<Record<string, HTMLButtonElement | null>>,
): CurveGeometry[] {
  const [curves, setCurves] = useState<CurveGeometry[]>([]);

  const measure = useCallback(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const gridRect = grid.getBoundingClientRect();
    const next: CurveGeometry[] = [];
    for (const route of routes) {
      const left = leftRefs.current[route.id];
      const right = rightRefs.current[route.providerId];
      if (!left || !right) continue;
      const leftRect = left.getBoundingClientRect();
      const rightRect = right.getBoundingClientRect();
      if (rightRect.width === 0 || leftRect.width === 0) continue;
      const x1 = leftRect.right - gridRect.left;
      const y1 = leftRect.top + leftRect.height / 2 - gridRect.top;
      const x2 = rightRect.left - gridRect.left;
      const y2 = rightRect.top + rightRect.height / 2 - gridRect.top;
      const dx = Math.max(24, (x2 - x1) * 0.5);
      next.push({
        routeId: route.id,
        providerId: route.providerId,
        d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
        x1,
        y1,
        x2,
        y2,
      });
    }
    setCurves(next);
  }, [gridRef, leftRefs, rightRefs, routes]);

  useLayoutEffect(() => {
    measure();
    const grid = gridRef.current;
    if (!grid || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(grid);
    return () => observer.disconnect();
  }, [gridRef, measure]);

  return curves;
}

function RoutingCurvesSvg({
  curves,
  hoveredRouteId,
  hoveredProviderId,
}: {
  curves: readonly CurveGeometry[];
  hoveredRouteId: string | null;
  hoveredProviderId: string | null;
}) {
  const hasHover = hoveredRouteId !== null || hoveredProviderId !== null;
  const isCurveActive = (curve: CurveGeometry) =>
    curve.routeId === hoveredRouteId || curve.providerId === hoveredProviderId;
  const sorted = [...curves].sort(
    (a, b) => Number(isCurveActive(a)) - Number(isCurveActive(b)),
  );

  return (
    <svg className={styles.svgLayer} aria-hidden="true">
      {sorted.map((curve) => {
        const active = isCurveActive(curve);
        const dimmed = hasHover && !active;
        return (
          <g key={curve.routeId}>
            <path
              d={curve.d}
              className={styles.curve}
              data-active={active ? "true" : undefined}
              data-dimmed={dimmed ? "true" : undefined}
            />
            <circle
              cx={curve.x1}
              cy={curve.y1}
              r={2.5}
              className={styles.anchorDot}
              data-active={active ? "true" : undefined}
              data-dimmed={dimmed ? "true" : undefined}
            />
            <circle
              cx={curve.x2}
              cy={curve.y2}
              r={2.5}
              className={styles.anchorDot}
              data-active={active ? "true" : undefined}
              data-dimmed={dimmed ? "true" : undefined}
            />
          </g>
        );
      })}
    </svg>
  );
}

function RouteNodeButton({
  route,
  active,
  setRef,
  onHover,
  onClick,
}: {
  route: RoutingTierItem;
  active: boolean;
  setRef: (node: HTMLButtonElement | null) => void;
  onHover: (id: string | null) => void;
  onClick: () => void;
}) {
  return (
    <button
      ref={setRef}
      type="button"
      className={styles.routeNode}
      data-slot="routing-tier-node"
      data-active={active ? "true" : undefined}
      onMouseEnter={() => onHover(route.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(route.id)}
      onBlur={() => onHover(null)}
      onClick={onClick}
    >
      <span className={styles.routeTop}>
        <span className={styles.routeModel}>{route.modelLabel}</span>
        {route.effort ? (
          <span className={styles.effortBadge}>{route.effort}</span>
        ) : null}
      </span>
      <span className={styles.routeSub}>
        <span className={styles.routeTier}>{tierSubtitle(route)}</span>
        <span className={styles.inlineProvider}>
          <span className={styles.inlineProviderLogo} aria-hidden="true">
            <ProviderLogo providerId={route.providerId} />
          </span>
          {route.providerLabel}
        </span>
      </span>
    </button>
  );
}

function ProviderTargetButton({
  provider,
  highlighted,
  setRef,
  onHover,
  onClick,
}: {
  provider: ProviderTarget;
  highlighted: boolean;
  setRef: (node: HTMLButtonElement | null) => void;
  onHover: (id: string | null) => void;
  onClick: () => void;
}) {
  return (
    <button
      ref={setRef}
      type="button"
      className={styles.providerNode}
      data-slot="routing-provider-node"
      data-highlighted={highlighted ? "true" : undefined}
      onMouseEnter={() => onHover(provider.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(provider.id)}
      onBlur={() => onHover(null)}
      onClick={onClick}
    >
      <span className={styles.providerIdentity}>
        <span className={styles.providerLogo} aria-hidden="true">
          <ProviderLogo providerId={provider.id} />
        </span>
        <span className={styles.providerLabel}>{provider.label}</span>
      </span>
      <span className={styles.providerCount}>{provider.count}</span>
    </button>
  );
}

function RoutingMapCanvas({
  routes,
  providers,
  onOpenRouting,
}: {
  routes: readonly RoutingTierItem[];
  providers: readonly ProviderTarget[];
  onOpenRouting: () => void;
}) {
  const [hoveredRouteId, setHoveredRouteId] = useState<string | null>(null);
  const [hoveredProviderId, setHoveredProviderId] = useState<string | null>(
    null,
  );
  const gridRef = useRef<HTMLDivElement | null>(null);
  const leftRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const rightRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const curves = useRoutingCurves(routes, gridRef, leftRefs, rightRefs);
  const activeRoute = routes.find((entry) => entry.id === hoveredRouteId);
  const highlightedProviderId =
    hoveredProviderId ?? activeRoute?.providerId ?? null;

  return (
    <div className={styles.canvas}>
      <div className={styles.colHeads} aria-hidden="true">
        <p className={styles.colLabel}>Routing</p>
        <p className={`${styles.colLabel} ${styles.colLabelRight}`}>
          Providers
        </p>
      </div>
      <div className={styles.mapGrid} ref={gridRef}>
        <RoutingCurvesSvg
          curves={curves}
          hoveredRouteId={hoveredRouteId}
          hoveredProviderId={hoveredProviderId}
        />
        <div className={styles.leftCol}>
          {routes.map((route) => (
            <RouteNodeButton
              key={route.id}
              route={route}
              active={
                hoveredRouteId === route.id ||
                hoveredProviderId === route.providerId
              }
              setRef={(node) => {
                leftRefs.current[route.id] = node;
              }}
              onHover={setHoveredRouteId}
              onClick={onOpenRouting}
            />
          ))}
        </div>
        <div className={styles.rightCol}>
          {providers.map((provider) => (
            <ProviderTargetButton
              key={provider.id}
              provider={provider}
              highlighted={highlightedProviderId === provider.id}
              setRef={(node) => {
                rightRefs.current[provider.id] = node;
              }}
              onHover={setHoveredProviderId}
              onClick={onOpenRouting}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function RoutingMapView({
  model,
  onOpenRouting,
}: {
  model: ActiveModelSummary;
  onOpenRouting: () => void;
}) {
  const providers = useMemo(
    () => uniqueProviders(model.routes),
    [model.routes],
  );

  return (
    <section
      className={styles.section}
      aria-label="Model routing map"
      data-slot="routing-map"
    >
      <div className={styles.card}>
        <RoutingHeader model={model} />
        {model.routes.length > 0 ? (
          <RoutingMapCanvas
            routes={model.routes}
            providers={providers}
            onOpenRouting={onOpenRouting}
          />
        ) : null}
      </div>
      {model.notice || model.fault ? (
        <div className={styles.banners}>
          {model.notice ? <Banner title={model.notice} /> : null}
          {model.fault ? <Banner tone="error" title={model.fault} /> : null}
        </div>
      ) : null}
    </section>
  );
}
