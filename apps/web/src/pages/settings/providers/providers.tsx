import {
  useAddProviderDialog,
  type AddProviderDialogProps,
} from "./add-provider-dialog.model.ts";
import { AddProviderDialogView } from "./add-provider-dialog.view.tsx";
import { CustomProviderRow } from "./custom-providers.tsx";
import { useProfiles } from "../profiles/profiles.model.ts";
import { ProfilesView } from "../profiles/profiles.view.tsx";
import { useProvidersSection } from "./providers.model.ts";
import { ProvidersSectionView } from "./providers.view.tsx";

export function AddProviderDialog(props: AddProviderDialogProps) {
  return <AddProviderDialogView {...useAddProviderDialog(props)} />;
}

function Profiles() {
  return <ProfilesView {...useProfiles()} />;
}

export function ProvidersSection({ onChanged }: { onChanged: () => void }) {
  const { view, customProviders, addDialog } = useProvidersSection(onChanged);
  return (
    <ProvidersSectionView
      {...view}
      customEndpoints={customProviders.map((provider) => ({
        id: provider.id,
        endpoint: (
          <CustomProviderRow provider={provider} onChanged={onChanged} />
        ),
      }))}
      addDialog={<AddProviderDialog {...addDialog} />}
      profiles={<Profiles />}
    />
  );
}
