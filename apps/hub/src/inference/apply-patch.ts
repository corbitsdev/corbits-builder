import type { AdapterFactory } from "@intx/inference";
import { type } from "arktype";
import { ApplyPatchArguments } from "../builds/apply-patch.ts";
import { APPLY_PATCH_DESCRIPTION } from "../config/tools.ts";

const AddedItemJSON = type("string.json.parse").to({
  type: "'response.output_item.added'",
  item: "unknown",
});
const APPLY_PATCH = "apply_patch";
const applyPatchTool = {
  type: "function",
  name: APPLY_PATCH,
  description: APPLY_PATCH_DESCRIPTION,
  parameters: ApplyPatchArguments.toJsonSchema(),
};
const EDIT_FILE = "edit_file";
const FunctionCall = type({
  type: "'function_call'",
  name: "string",
  "arguments?": "string",
});
// Non-GPT models such as Grok share the Responses adapter and are not trained on apply_patch.
const GPT_MODEL_PREFIX = "gpt-";
const OutputJSON = type("string.json.parse").to({ output: "unknown[]" });
const PatchJSON = type("string.json.parse").to(ApplyPatchArguments);
const RequestJSON = type("string.json.parse").to({
  "input?": "unknown[]",
  "tools?": type({ "name?": "unknown" }).array(),
});

function renameToEditFile(item: unknown): void {
  const call = FunctionCall(item);
  if (call instanceof type.errors || call.name !== APPLY_PATCH) return;
  call.name = EDIT_FILE;
}

function editFileEvent(sseData: string): string {
  if (!sseData.includes(APPLY_PATCH)) return sseData;
  const event = AddedItemJSON(sseData);
  if (event instanceof type.errors) return sseData;
  renameToEditFile(event.item);
  return JSON.stringify(event);
}

function editFileResponse(responseBody: string): string {
  const body = OutputJSON(responseBody);
  if (body instanceof type.errors) return responseBody;
  for (const item of body.output) renameToEditFile(item);
  return JSON.stringify(body);
}

export function withApplyPatch(factory: AdapterFactory): AdapterFactory {
  return (source, quirks) => {
    const adapter = factory(source, quirks);
    return {
      ...adapter,
      buildRequest: (messages, model, options) => {
        const request = adapter.buildRequest(messages, model, options);
        if (!model.startsWith(GPT_MODEL_PREFIX)) return request;
        const body = RequestJSON.assert(request.body);
        if (!body.tools?.some((tool) => tool.name === EDIT_FILE))
          return request;
        body.tools.push(applyPatchTool);
        // Replay prior patch calls under apply_patch so the model sees the tool it called.
        for (const item of body.input ?? []) {
          const call = FunctionCall(item);
          if (call instanceof type.errors || call.name !== EDIT_FILE) continue;
          if (PatchJSON(call.arguments) instanceof type.errors) continue;
          call.name = APPLY_PATCH;
        }
        return { ...request, body: JSON.stringify(body) };
      },
      parseResponse: (sseData) => adapter.parseResponse(editFileEvent(sseData)),
      parseJSONResponse: (responseBody) =>
        adapter.parseJSONResponse(editFileResponse(responseBody)),
    };
  };
}
