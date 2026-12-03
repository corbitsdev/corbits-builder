import { reader } from "@corbits-builder/environment";
import { type } from "arktype";

const WorkflowChildEnvironment = type({
  "+": "delete",
  "SIDECAR_DATA_DIR?": "string",
  "SIDECAR_SIGNING_PRIVATE_KEY?": "string",
  "SIDECAR_SIGNING_PUBLIC_KEY?": "string",
});

// Interchange sets these variables on workflow child processes; Builder reads them to sign commits
// and locate each project's kept workspace under the sidecar data directory.
export const readWorkflowChildEnvironment = reader(WorkflowChildEnvironment);
