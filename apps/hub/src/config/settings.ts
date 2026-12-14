export const settingsWording = Object.freeze({
  enabled: true,
});

// What the credential and model connection routes say with a refusal's code. A code with
// no entry is answered with the generic line.
const CREDENTIAL_REFUSALS: Readonly<Record<string, string>> = {
  forbidden: "You may not do that in this workspace.",
  invalid_request: "The request is not one this route takes.",
  invalid_json: "The request body is not JSON.",
  credential_not_found: "No such credential.",
  credential_name_taken: "A credential of that name already exists here.",
  credential_in_use:
    "A model connection runs on this credential. Remove the connection first.",
  credential_not_tenant_owned:
    "A model connection can only run on a credential the workspace holds, not one person's.",
  credential_origin_mismatch:
    "This key can only be sent to the address it was saved for.",
  credential_kind_unsupported:
    "A server key or a sign-in is replaced by connecting or signing in again.",
  model_provider_not_found: "No such model connection.",
  model_provider_name_taken:
    "A model connection of that name already exists here.",
  model_provider_kind_unknown:
    "That is not a model provider kind this hub calls.",
  invalid_model_provider: "A model connection needs a name.",
  invalid_base_url:
    "The base URL must be an http or https address with no credentials, query or fragment.",
  tenant_not_found: "No such workspace.",
};

export const credentialRefusal = (code: string): string =>
  CREDENTIAL_REFUSALS[code] ?? "The request was refused.";
