import { reader } from "@corbits-builder/environment";
import { type } from "arktype";

/**
 * A workflow child's environment, as Interchange's sidecar starts it: the sidecar's signing key
 * and its data folder. The child signs a run's conversation commits with the key (workflow-host
 * substrate-factory.ts createStepStorageSigner), and the coder's tools sign its app commits with
 * it; the child keeps each run's state under the data folder, and the coder's tools keep each
 * project's app workspace there. Interchange sets and checks these; Builder only reads them.
 */
export const readWorkflowChildEnvironment = reader(
  type({
    "+": "delete",
    "SIDECAR_DATA_DIR?": "string",
    "SIDECAR_SIGNING_PUBLIC_KEY?": "string",
    "SIDECAR_SIGNING_PRIVATE_KEY?": "string",
  }),
);
