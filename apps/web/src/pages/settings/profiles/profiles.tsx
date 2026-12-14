import { useProfiles } from "./profiles.model.ts";
import { ProfilesView } from "./profiles.view.tsx";

export function Profiles() {
  return <ProfilesView {...useProfiles()} />;
}
