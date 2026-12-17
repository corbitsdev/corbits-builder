import type { CustomProviderFields } from "./custom-providers.types.ts";

export type ProviderPickerGroup = "login" | "api_key" | "gateway";

export type ProviderPickerChoice = {
  id: string;
  label: string;
  hint: string;
  tip?: string;
  group?: ProviderPickerGroup;
};

export type OAuthFallbackOption = {
  hint: string;
  actionLabel: string;
  onUseApiKey: () => void;
};

/** What the dialog asks for. */
export type AddProviderStep =
  | {
      /** A compact tile per provider, and the key of the one picked. */
      kind: "pick";
      choices: readonly ProviderPickerChoice[];
      chosenId: string | undefined;
      chosenLabel?: string | undefined;
      chosenKind: "login" | "api_key";
      oauthFallback?: OAuthFallbackOption | undefined;
      onChoose: (id: string) => void;
    }
  | {
      /**
       * The key of one provider: the one picked from the tiles, or the one the dialog was opened
       * for, by name once it is known.
       */
      kind: "key";
      provider: string | null;
      /** Back to the tiles; absent when the dialog was opened for this provider alone. */
      onBack?: (() => void) | undefined;
    }
  | {
      /** A custom endpoint's fields, reached from its card or opened directly. */
      kind: "endpoint";
      form: CustomProviderFields;
      notice?: string | null | undefined;
      onBack?: (() => void) | undefined;
    };

export type AddProviderDialogViewProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Why the providers could not be read. */
  fault: string | null;
  step: AddProviderStep;
  /** The key being pasted, in the step that asks for one. */
  apiKey: string;
  onApiKeyChange: (apiKey: string) => void;
  /** Testing and saving; the fields and both buttons wait. */
  busy: boolean;
  /** Allows closing and canceling while waiting for an external OAuth sign-in. */
  canCancel?: boolean | undefined;
  /** Reopens the active OAuth sign-in window if it was closed or blocked. */
  onReopenSignIn?: (() => void) | undefined;
  /** Enough is filled in to test. */
  ready: boolean;
  onSubmit: () => void;
};
