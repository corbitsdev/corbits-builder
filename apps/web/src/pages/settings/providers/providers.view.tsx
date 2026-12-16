import type { ReactNode } from "react";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import { ChevronRight, Plus } from "lucide-react";
import { wording } from "../../../config.ts";
import {
  Banner,
  Button,
  QuietState,
  type Tone,
  uiIcon,
} from "../../../components/primitives.tsx";
import { ProviderLogo } from "./provider-logos.tsx";
import { RoutingMapView } from "./routing-map.view.tsx";
import type {
  ProviderItem,
  ProviderStatus,
  ProvidersSectionViewProps,
} from "./providers.types.ts";
import styles from "./providers.module.css";

const copy = wording.providers;

const FAULT_STATUS: Partial<
  Record<ProviderStatus, { tone: Tone; label: string }>
> = {
  refused: { tone: "error", label: copy.status.refused },
  unavailable: { tone: "warning", label: copy.status.unavailable },
  unconfigured: { tone: "warning", label: copy.status.unconfigured },
};

function ConnectedProviderRow({
  provider,
  signingIn,
  onSignIn,
  onConnectProvider,
}: {
  provider: ProviderItem;
  signingIn: string | null;
  onSignIn: (id: string) => void;
  onConnectProvider: (id: string) => void;
}) {
  const faultStatus = FAULT_STATUS[provider.status];
  const isSigningIn = signingIn === provider.id;
  const actionLabel =
    provider.kind === "login"
      ? isSigningIn
        ? copy.waiting
        : copy.signInAgain
      : "Update key";

  return (
    <button
      type="button"
      className={styles.providerRow}
      data-slot="connected-provider-row"
      data-status={provider.status}
      disabled={provider.kind === "login" && signingIn !== null}
      onClick={() =>
        provider.kind === "login"
          ? onSignIn(provider.id)
          : onConnectProvider(provider.id)
      }
    >
      <span className={styles.providerMain}>
        <span className={styles.rowLogo} aria-hidden="true">
          <ProviderLogo providerId={provider.id} />
        </span>
        <span className={styles.rowText}>
          <span className={styles.rowName}>{provider.label}</span>
          {provider.source ? (
            <span className={styles.rowSource}>{provider.source}</span>
          ) : null}
        </span>
        {faultStatus ? (
          <QuietState tone={faultStatus.tone} dot>
            {faultStatus.label}
          </QuietState>
        ) : null}
      </span>
      <span className={styles.rowTrailing}>
        <span className={styles.rowAction}>{actionLabel}</span>
        <ChevronRight
          aria-hidden="true"
          style={uiIcon}
          className={styles.rowChevron}
        />
      </span>
    </button>
  );
}

function QuickConnectCard({
  id,
  label,
  hint,
  disabled,
  onClick,
}: {
  id: string;
  label: string;
  hint: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.quickCard}
      data-slot="quick-connect-card"
      disabled={disabled}
      onClick={onClick}
    >
      <span className={styles.quickHead}>
        <span className={styles.quickIdentity}>
          <span className={styles.rowLogo} aria-hidden="true">
            <ProviderLogo providerId={id} />
          </span>
          <span className={styles.quickTitle}>{label}</span>
        </span>
        <ChevronRight
          aria-hidden="true"
          style={uiIcon}
          className={styles.rowChevron}
        />
      </span>
      <span className={styles.quickHint}>{hint}</span>
    </button>
  );
}

function QuickConnectEmptyState({
  providers,
  signingIn,
  canAddCustom,
  onSignIn,
  onConnectProvider,
  onAddCustom,
}: {
  providers: readonly ProviderItem[];
  signingIn: string | null;
  canAddCustom: boolean;
  onSignIn: (id: string) => void;
  onConnectProvider: (id: string) => void;
  onAddCustom: () => void;
}) {
  const loginProviders = providers.filter((item) => item.kind === "login");
  const apiKeyProviders = providers.filter((item) => item.kind === "api_key");
  const showApiKeyGroup = apiKeyProviders.length > 0 || canAddCustom;

  return (
    <div className={styles.emptyGroups} data-slot="providers-empty-grid">
      {loginProviders.length > 0 ? (
        <div className={styles.emptyGroup}>
          <p className={styles.emptyGroupLabel}>{copy.loginGroup}</p>
          <div
            className={styles.quickGrid}
            role="group"
            aria-label={copy.loginGroup}
          >
            {loginProviders.map((provider) => (
              <QuickConnectCard
                key={provider.id}
                id={provider.id}
                label={provider.label}
                hint={signingIn === provider.id ? copy.waiting : provider.hint}
                disabled={signingIn !== null}
                onClick={() => onSignIn(provider.id)}
              />
            ))}
          </div>
        </div>
      ) : null}
      {loginProviders.length > 0 && showApiKeyGroup ? (
        <hr className={styles.divider} />
      ) : null}
      {showApiKeyGroup ? (
        <div className={styles.emptyGroup}>
          <p className={styles.emptyGroupLabel}>{copy.apiKeyGroup}</p>
          <div
            className={styles.quickGrid}
            role="group"
            aria-label={copy.apiKeyGroup}
          >
            {apiKeyProviders.map((provider) => (
              <QuickConnectCard
                key={provider.id}
                id={provider.id}
                label={provider.label}
                hint={provider.hint}
                onClick={() => onConnectProvider(provider.id)}
              />
            ))}
            {canAddCustom ? (
              <QuickConnectCard
                id="custom-endpoint"
                label={copy.custom.tile}
                hint={copy.custom.tileHint}
                onClick={onAddCustom}
              />
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function RoutingDialog({
  open,
  onOpenChange,
  profiles,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profiles: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={styles.routingDialog}>
        <DialogHeader>
          <DialogTitle>{copy.configuration}</DialogTitle>
        </DialogHeader>
        <DialogBody className={styles.routingBody}>{profiles}</DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function ModelRoutingHeader({
  onAddProvider,
  onOpenProfiles,
}: {
  onAddProvider: () => void;
  onOpenProfiles: () => void;
}) {
  return (
    <header className={styles.header}>
      <div className={styles.headerText}>
        <h2 className={styles.title}>{copy.section}</h2>
        <p className={styles.lead}>{copy.lead}</p>
      </div>
      <div className={styles.headerActions}>
        <Button variant="outline" size="sm" onClick={onOpenProfiles}>
          {copy.configuration}
        </Button>
        <Button variant="outline" size="sm" onClick={onAddProvider}>
          <Plus aria-hidden="true" style={uiIcon} />
          {copy.add}
        </Button>
      </div>
    </header>
  );
}

export function ProvidersSectionView({
  fault,
  providers,
  signingIn,
  onSignIn,
  onConnectProvider,
  onAddProvider,
  customEndpoints,
  canAddCustom,
  onAddCustom,
  addDialog,
  activeModel,
  routingOpen,
  onRoutingOpenChange,
  profiles,
}: ProvidersSectionViewProps) {
  const connectedProviders = providers.filter(
    (item) => item.status !== "not_connected",
  );
  const hasConnected =
    connectedProviders.length > 0 || customEndpoints.length > 0;
  const showRoutingMap = activeModel !== null && activeModel.options.length > 0;

  return (
    <div className={styles.root} data-slot="model-routing-section">
      <ModelRoutingHeader
        onAddProvider={onAddProvider}
        onOpenProfiles={() => onRoutingOpenChange(true)}
      />

      {fault === null ? null : <Banner tone="error" title={fault} />}

      {hasConnected ? (
        <div className={styles.providerList} data-slot="connected-providers">
          {connectedProviders.map((provider) => (
            <ConnectedProviderRow
              key={provider.id}
              provider={provider}
              signingIn={signingIn}
              onSignIn={onSignIn}
              onConnectProvider={onConnectProvider}
            />
          ))}
          {customEndpoints.map((entry) => (
            <div key={entry.id} className={styles.customRowWrap}>
              {entry.endpoint}
            </div>
          ))}
        </div>
      ) : (
        <QuickConnectEmptyState
          providers={providers}
          signingIn={signingIn}
          canAddCustom={canAddCustom}
          onSignIn={onSignIn}
          onConnectProvider={onConnectProvider}
          onAddCustom={onAddCustom}
        />
      )}

      {showRoutingMap ? (
        <RoutingMapView
          model={activeModel}
          onOpenRouting={() => onRoutingOpenChange(true)}
        />
      ) : null}

      {addDialog}

      <RoutingDialog
        open={routingOpen}
        onOpenChange={onRoutingOpenChange}
        profiles={profiles}
      />
    </div>
  );
}
