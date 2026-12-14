import { AddProviderDialog } from "./add-provider-dialog.tsx";
import { CustomProviderRow } from "./custom-providers.tsx";
import { Profiles } from "../profiles/profiles.tsx";
import { useProvidersSection } from "./providers.model.ts";
import { ProvidersSectionView } from "./providers.view.tsx";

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
