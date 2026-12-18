// OAuth sign-in and refresh, for model providers and plugin services, with tokens stored through
// the Vault.
export {
  OAuthCallbackError,
  type CallbackFailureCode,
} from "./oauth/callback-server.ts";
export {
  baseTokensFromResponse,
  buildAuthorizeUrl,
  exchangeCode,
  generatePkce,
  generateState,
  OAuthMissingRefreshTokenError,
  OAuthTokenEndpointError,
  OAuthTokenResponseSchemaError,
  refreshTokenRequest,
  type BaseTokens,
  type FetchLike,
  type OAuthClientConfig,
  type Pkce,
  type TokenEndpointConfig,
  type TokenResponse,
} from "./oauth/client.ts";
export {
  mountOAuthLogin,
  type LoginState,
  type MountOAuthLoginOptions,
  type OAuthLoginProvider,
  type OAuthLoginProviders,
} from "./oauth/login.ts";
export {
  createOAuthRefreshStore,
  createRefreshTicker,
  type ClaimedCredential,
  type DueCredential,
  type OAuthRefreshStore,
  type OAuthTokenRefresher,
} from "./oauth/refresh.ts";
export {
  OAuthRegistrationError,
  registerMcpClient,
  type McpClientRegistration,
  type RegisterMcpClientOptions,
} from "./oauth/registration.ts";
export { OAUTH_PROVIDER_METADATA_KEY } from "./oauth/token-store.ts";
