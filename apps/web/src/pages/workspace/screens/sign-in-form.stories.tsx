import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import {
  SignInFormView,
  type SignInFormViewProps,
} from "@corbits-builder/plugin-ui/sign-in-form";

const SIGN_IN_URL =
  "https://hoster.example/oauth/authorize?response_type=code&state=story";

const signedOut = (lapsed: boolean): SignInFormViewProps["stage"] => ({
  step: "signedOut",
  lapsed,
  onSignIn: fn(),
  starting: false,
});

const signedIn = (
  account: string | undefined,
): SignInFormViewProps["stage"] => ({
  step: "signedIn",
  account,
  onUse: fn(),
  onSignInAgain: fn(),
  onDisconnect: fn(),
  starting: false,
  disconnecting: false,
});

const meta = {
  title: "Screens/Plugins/Sign-in form",
  component: SignInFormView,
  args: {
    about: "Hoster account",
    stage: { step: "reading" },
    warning: undefined,
    fault: undefined,
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: "36rem", padding: 16 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SignInFormView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Reading: Story = {};

export const SignIn: Story = {
  args: { stage: signedOut(false) },
  play: async ({ args, canvas, userEvent }) => {
    const button = canvas.getByRole("button", { name: "Sign in" });
    await expect(button).toHaveAccessibleDescription(
      /The sign-in page opens in a new tab/,
    );
    await userEvent.tab();
    await expect(button).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    if (args.stage.step === "signedOut")
      await expect(args.stage.onSignIn).toHaveBeenCalled();
  },
};

/** The provider stopped accepting the saved sign-in, for example by refusing a refresh. */
export const SignedOutAtProvider: Story = {
  args: { stage: signedOut(true) },
};

export const Waiting: Story = {
  args: { stage: { step: "waiting", url: SIGN_IN_URL, onCancel: fn() } },
};

export const SignedIn: Story = {
  args: { stage: signedIn("Acme team") },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Use this account" }),
    );
    if (args.stage.step === "signedIn")
      await expect(args.stage.onUse).toHaveBeenCalled();
  },
};

export const SignedInNoAccount: Story = {
  args: { stage: signedIn(undefined) },
};

/** Disconnect asks twice while something billable exists. */
export const DisconnectWithWarning: Story = {
  args: {
    stage: signedIn("Acme team"),
    warning:
      "A server rented for this project still costs $6 a month. Disconnecting does not remove it.",
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Disconnect" }));
    if (args.stage.step === "signedIn")
      await expect(args.stage.onDisconnect).not.toHaveBeenCalled();
    await userEvent.click(
      canvas.getByRole("button", { name: "Yes, disconnect" }),
    );
    if (args.stage.step === "signedIn")
      await expect(args.stage.onDisconnect).toHaveBeenCalled();
  },
};

export const OtherSession: Story = {
  args: {
    stage: signedOut(false),
    fault:
      "The sign-in came back to a browser that is not signed in as you. Sign in again from this browser.",
  },
};

export const ProviderMayHold: Story = {
  args: {
    stage: signedOut(false),
    fault:
      "Disconnected here. The provider may still hold the sign-in: remove it in your account there.",
  },
};
