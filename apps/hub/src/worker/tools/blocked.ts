// A specialist's way out when something outside its control stops the work. The call only records
// the block in the run's log; the director ends the run as blocked on its next request, and the
// coordinator reads why in the hub note.
import {
  REPORT_BLOCKED_TOOL,
  RunBlock,
} from "@corbits-builder/schemas/activity";
import { defineTool, type PluginTool } from "@corbits-builder/plugin/tools";
import {
  BLOCK_RECORDED,
  REPORT_BLOCKED_DESCRIPTION,
  REPORT_BLOCKED_FIELDS,
} from "../../config/tools.ts";
import { described } from "./schema.ts";

export const reportBlockedTool = (): PluginTool =>
  defineTool({
    name: REPORT_BLOCKED_TOOL,
    description: REPORT_BLOCKED_DESCRIPTION,
    input: described(RunBlock, REPORT_BLOCKED_FIELDS),
    run: () => BLOCK_RECORDED,
  }) as PluginTool;
