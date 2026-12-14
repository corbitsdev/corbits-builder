// Sealed credentials on Builder's tables. Material leaves the vault only through `material`, which
// the hub calls while a tool uses a credential; tools themselves get mediation, never bytes.
export { createEnvKeyCipher } from "./cipher.ts";
export { InvalidCredentialMaterialError } from "./material.ts";
export {
  createVault,
  CredentialNameTakenError,
  CredentialNotFoundError,
} from "./store.ts";

export type {
  CredentialCipher,
  CredentialKind,
  CredentialMaterial,
  StoredCredential,
  Vault,
  VaultDb,
} from "./types.ts";
