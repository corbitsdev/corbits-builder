// The worker's model binding: the provider, model, key and limits for one model call, read from the
// project's and the person's settings on every call, so a changed model applies to running agents.
import type { ModelBinding } from "@corbits-builder/worker-host";
import type { HubServices } from "../services.ts";
import { projectOf } from "../runs/labels.ts";

export function modelBinding(models: HubServices["models"]): ModelBinding {
  return {
    // The source is logical ("coordinator", "role/<role>"); the settings say which model it means,
    // so a model the agent named is not taken over the person's choice.
    bind: (run, source) =>
      models.bind(projectOf(run), run.principal, source.sourceId),
  };
}
