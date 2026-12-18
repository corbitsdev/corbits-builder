import coreByName from "./rules/core-by-name.ts";
import coreOnlyThroughSeam from "./rules/core-only-through-seam.ts";
import noHostCapabilityProbe from "./rules/no-host-capability-probe.ts";
import noPlanStateCheck from "./rules/no-plan-state-check.ts";
import noPluginBoundaryEscape from "./rules/no-plugin-boundary-escape.ts";
import noToolReplay from "./rules/no-tool-replay.ts";
import suppliedHostAllowlist from "./rules/supplied-host-allowlist.ts";

export default {
  meta: { name: "corbits-builder" },
  rules: {
    "core-by-name": coreByName,
    "core-only-through-seam": coreOnlyThroughSeam,
    "no-host-capability-probe": noHostCapabilityProbe,
    "no-plan-state-check": noPlanStateCheck,
    "no-plugin-boundary-escape": noPluginBoundaryEscape,
    "no-tool-replay": noToolReplay,
    "supplied-host-allowlist": suppliedHostAllowlist,
  },
};
