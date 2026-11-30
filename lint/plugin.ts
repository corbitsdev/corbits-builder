import noPlanStateCheck from "./rules/no-plan-state-check.ts";
import noPluginBoundaryEscape from "./rules/no-plugin-boundary-escape.ts";
import noToolReplay from "./rules/no-tool-replay.ts";
import noVendorInterchangePath from "./rules/no-vendor-interchange-path.ts";

export default {
  meta: { name: "corbits-builder" },
  rules: {
    "no-plan-state-check": noPlanStateCheck,
    "no-plugin-boundary-escape": noPluginBoundaryEscape,
    "no-tool-replay": noToolReplay,
    "no-vendor-interchange-path": noVendorInterchangePath,
  },
};
