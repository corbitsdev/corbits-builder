import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn } from "storybook/test";
import type { AuthViewProps } from "./auth.types.ts";
import { AuthView } from "./auth.view.tsx";

function Host(args: AuthViewProps) {
  const [mode, setMode] = useState(args.mode);
  const [name, setName] = useState(args.name);
  const [email, setEmail] = useState(args.email);
  const [password, setPassword] = useState(args.password);

  return (
    <AuthView
      {...args}
      mode={mode}
      onModeChange={(next) => {
        setMode(next);
        args.onModeChange(next);
      }}
      name={name}
      onNameChange={setName}
      email={email}
      onEmailChange={setEmail}
      password={password}
      onPasswordChange={setPassword}
    />
  );
}

const meta = {
  title: "Screens/Auth",
  component: AuthView,
  parameters: {
    layout: "fullscreen",
  },
  args: {
    mode: "sign-in",
    onModeChange: fn(),
    name: "",
    onNameChange: fn(),
    email: "",
    onEmailChange: fn(),
    password: "",
    onPasswordChange: fn(),
    passwordMin: 12,
    busy: false,
    error: null,
    onSubmit: fn(),
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof AuthView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SignIn: Story = { tags: ["visual"] };

export const SignUp: Story = {
  tags: ["visual"],
  args: {
    mode: "sign-up",
    name: "Alex Rivera",
    email: "alex@example.com",
    password: "correct horse battery",
  },
};

export const SignInError: Story = {
  tags: ["visual"],
  args: {
    mode: "sign-in",
    email: "alex@example.com",
    password: "wrong-password",
    error: "Invalid email or password.",
  },
};

export const Submitting: Story = {
  args: {
    mode: "sign-in",
    email: "alex@example.com",
    password: "correct horse battery",
    busy: true,
  },
};
