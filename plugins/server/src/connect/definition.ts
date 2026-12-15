import { defineSurface } from "@corbits-builder/plugin";
import { type } from "arktype";

// The server saves the server only once Builder's key has signed in to it, so the settled line can say
// it connected.
export const text = {
  title: "Connect your server",
  about:
    "Rent a server with Ubuntu or Debian from any hosting provider, and give them the key below.",
  // Erasing is not to be missed, so this stays at the words' own strength.
  rebuild:
    "Using a server you already have? Rebuild it with this key from your provider's control panel. Rebuilding erases everything on it.",
  settled: "Server connected",
};

export default defineSurface({
  slot: "modal",
  persistence: "turn",
  input: type({ "+": "reject" }),
  output: type({ "+": "reject", saved: "true" }),
  // The form needs nothing prepared, but the host shows a screen only once it is prepared.
  prepare: () => ({}),
  describe: {
    says: {
      label: () => text.title,
      chose: () => text.settled,
    },
    summary:
      "Gives the person Builder's key for their hosting provider, takes the server's address, checks the key signs in, and saves the server. The answer is { saved: true }.",
    when: "The app is to go on the person's own server and none is saved, they want another, or a publish said the server refused Builder's key.",
    unless: "A saved server still accepts the key and they keep it.",
    fields: {},
  },
});
