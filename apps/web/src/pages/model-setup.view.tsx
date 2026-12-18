import { wording } from "../config.ts";
import {
  AuthLayout,
  Badge,
  DitherCanvas,
  KindCardGrid,
  type KindCardOption,
} from "@corbits/react-ui";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import {
  Banner,
  EntryHeading,
  QuietButton,
} from "../components/primitives.tsx";
import { ProviderLogo } from "./settings/providers/provider-logos.tsx";
import styles from "./model-setup.module.css";
import type {
  EnableAiDialogViewProps,
  ModelSetupViewProps,
  ProviderTile,
  ProviderTilesProps,
} from "./model-setup.types.ts";

const copy = wording.providers;

function tileOption(
  provider: ProviderTile,
  signingIn: string | null,
): KindCardOption {
  return {
    id: provider.id,
    title: provider.label,
    icon: <ProviderLogo providerId={provider.id} />,
    // A sign-in finishes in another window, so its row says it is waiting, in the tag's place:
    // a row keeps one height, with no line below the name to hold it.
    badge:
      signingIn === provider.id ? (
        <span className={styles.waiting}>{copy.waiting}</span>
      ) : (
        <Badge tone="neutral">{copy.kindTags[provider.kind]}</Badge>
      ),
    disabled: signingIn !== null,
  };
}

function ProviderTiles({
  fault,
  tiles,
  signingIn,
  onSignIn,
  onAddKey,
}: ProviderTilesProps) {
  const banner = fault === null ? null : <Banner tone="error" title={fault} />;
  if (tiles === null) return banner;
  return (
    <>
      {banner}
      <KindCardGrid
        label={copy.loginGroup}
        className={styles.tiles ?? ""}
        options={tiles.logins.map((provider) =>
          tileOption(provider, signingIn),
        )}
        onChange={onSignIn}
      />
      <KindCardGrid
        label={copy.apiKeyGroup}
        className={styles.tiles ?? ""}
        options={tiles.apiKeys.map((provider) =>
          tileOption(provider, signingIn),
        )}
        onChange={onAddKey}
      />
    </>
  );
}

export function ModelSetupView({ providers, onLater }: ModelSetupViewProps) {
  return (
    <AuthLayout className={styles.layout ?? ""} panel={<DitherCanvas />}>
      <div className={styles.setup}>
        <EntryHeading title={copy.connect} lead={copy.noneHint} />
        <ProviderTiles {...providers} />
        <div className={styles.later}>
          <QuietButton onClick={onLater}>
            {wording.action.skipForNow}
          </QuietButton>
          <p>{copy.addLater}</p>
        </div>
      </div>
    </AuthLayout>
  );
}

export function EnableAiDialogView({
  open,
  onOpenChange,
  providers,
}: EnableAiDialogViewProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.connect}</DialogTitle>
          <DialogDescription>{copy.noneHint}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ProviderTiles {...providers} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
