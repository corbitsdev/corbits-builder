import coreByName from "./rules/core-by-name.ts";
import coreOnlyThroughSeam from "./rules/core-only-through-seam.ts";
import noBareMockModule from "./rules/no-bare-mock-module.ts";
import noCustomComposerApprove from "./rules/no-custom-composer-approve.ts";
import noDualTurnEmit from "./rules/no-dual-turn-emit.ts";
import noHostCapabilityProbe from "./rules/no-host-capability-probe.ts";
import noPlanStateCheck from "./rules/no-plan-state-check.ts";
import noPluginBoundaryEscape from "./rules/no-plugin-boundary-escape.ts";
import noRenderStateLatch from "./rules/no-render-state-latch.ts";
import noRoomVariables from "./rules/no-room-variables.ts";
import noSyncEffectSetState from "./rules/no-sync-effect-set-state.ts";
import noToolReplay from "./rules/no-tool-replay.ts";
import pluginStructure from "./rules/plugin-structure.ts";
import requireViewStory from "./rules/require-view-story.ts";
import shellOnlyTools from "./rules/shell-only-tools.ts";
import suppliedHostAllowlist from "./rules/supplied-host-allowlist.ts";
import testQuality from "./rules/test-quality.ts";

export default {
  meta: { name: "corbits-builder" },
  rules: {
    "core-by-name": coreByName,
    "core-only-through-seam": coreOnlyThroughSeam,
    "no-bare-mock-module": noBareMockModule,
    "no-custom-composer-approve": noCustomComposerApprove,
    "no-dual-turn-emit": noDualTurnEmit,
    "no-host-capability-probe": noHostCapabilityProbe,
    "no-plan-state-check": noPlanStateCheck,
    "no-plugin-boundary-escape": noPluginBoundaryEscape,
    "no-render-state-latch": noRenderStateLatch,
    "no-room-variables": noRoomVariables,
    "no-sync-effect-set-state": noSyncEffectSetState,
    "no-tool-replay": noToolReplay,
    "plugin-structure": pluginStructure,
    "require-view-story": requireViewStory,
    "shell-only-tools": shellOnlyTools,
    "supplied-host-allowlist": suppliedHostAllowlist,
    "test-quality": testQuality,
  },
};
