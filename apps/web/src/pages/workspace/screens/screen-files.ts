import { installRoles } from "../roles.ts";
import { installScreens, type ScreenFiles } from "./screens.ts";

const manifests = import.meta.glob<ScreenFiles["manifests"][string]>(
  "@plugins/*/plugin.ts",
  { eager: true, import: "default" },
);

// Only these files of a plugin are bundled: the rest of its folder is the server's, which may not
// run in a browser.
const definitions = import.meta.glob("@plugins/*/src/*/definition.ts", {
  eager: true,
  import: "default",
});

installRoles({ manifests, definitions });
installScreens({
  manifests,
  definitions,
  views: import.meta.glob<ScreenFiles["views"][string]>(
    "@plugins/*/src/*/view.tsx",
    { eager: true, import: "default" },
  ),
});
