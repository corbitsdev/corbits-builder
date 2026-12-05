/** What a person reads in the kit's components, by component. */
export const text = {
  credentialForm: {
    scope: "Save for",
    save: "Save",
    saving: "Saving…",
    show: "Show",
    hide: "Hide",
    refused: (code: string) => `Not saved. Try again in a moment. (${code})`,
    scopes: { project: "This project", workspace: "Workspace" },
  },
  documentBlock: {
    version: (version: number) => `v${String(version)}`,
    openShort: "Open",
    open: "Read the full document",
    // Several blocks can share a card, so each link's name says which document it opens.
    openNamed: (title: string) => `Read the full document: ${title}`,
  },
  screenActions: {
    anyway: (accept: string) => `${accept} anyway`,
    discard: (accept: string, pending: string) =>
      `${accept} and discard ${pending}?`,
    unsent: (accept: string) => `${accept} without sending what you typed?`,
    keep: "Keep reviewing",
  },
  serverKeyForm: {
    publicKey: "The key to give your hosting provider",
    publicKeyHint:
      "Paste this key where your hosting provider asks for an SSH key when you rent the server.",
    keyKept: "This key stays the same if you leave and come back.",
    making: "Making a key…",
    reading: "Reading your saved server…",
    keyFailed: "A key couldn't be made. Try again in a moment.",
    copy: "Copy",
    copied: "Copied",
    copyFailed: "Not copied. Select the key and copy it yourself.",
    savedServer: "Connected server",
    onServer:
      "Your server needs this key. If your hosting provider didn't add it, rebuild the server with it from their control panel.",
    useSaved: "Use this server",
    another: "Connect a different server",
    newKey: "Make a new key",
    address: "Server address",
    addressHint:
      "Its IP address or host name, as your hosting provider shows it.",
    save: "Connect",
    saving: "Connecting…",
    readFailed: "Your saved server couldn't be read. Try again in a moment.",
    refused: (code: string): string => {
      switch (code) {
        case "invalid_address":
          return "That isn't a server address. Use the server's IP address or host name.";
        case "address_refused":
          return "That address is on a private network. Use the server's public address.";
        case "server_unreachable":
          return "The server didn't answer. Check the address, and that the server is running.";
        case "server_refused_key":
          return "The server didn't accept the key yet. Add it at your hosting provider, then try again.";
        case "server_host_key_mismatch":
          return "The server changed while it was being connected. Try again in a moment.";
        case "server_key_not_issued":
          return "This key was replaced. Make a new key, add it at your hosting provider, then try again.";
        default:
          return "Not connected. Try again in a moment.";
      }
    },
  },
  signInForm: {
    reading: "Reading your sign-in…",
    signIn: "Sign in",
    signInHint:
      "The sign-in page opens in a new tab. Come back to this one once you've signed in.",
    signedOut:
      "The provider stopped accepting this sign-in. Sign in again to keep going.",
    waiting: "Waiting for you to sign in…",
    openAgain: "Open the sign-in page again",
    cancel: "Cancel",
    signedInAs: (account: string) => `Signed in as ${account}`,
    signedIn: "Signed in",
    use: "Use this account",
    signInAgain: "Sign in again",
    disconnect: "Disconnect",
    confirmDisconnect: "Yes, disconnect",
    disconnecting: "Disconnecting…",
    providerMayHold:
      "Disconnected here. The provider may still hold the sign-in: remove it in your account there.",
    readFailed: "Your sign-in couldn't be read. Try again in a moment.",
    failed: (code: string): string => {
      switch (code) {
        case "sign_in_refused":
          return "The sign-in was cancelled at the provider.";
        case "sign_in_other_session":
          return "The sign-in came back to a browser that isn't signed in as you. Sign in again from this browser.";
        case "sign_in_expired":
        case "late":
          return "The sign-in took too long. Try again.";
        case "sign_in_replaced":
          return "A newer sign-in took this one's place.";
        case "sign_in_unregistered":
          return "The provider isn't taking sign-ins right now. Try again later.";
        default:
          return "Not signed in. Try again in a moment.";
      }
    },
    notDisconnected: "Not disconnected. Try again in a moment.",
  },
};
