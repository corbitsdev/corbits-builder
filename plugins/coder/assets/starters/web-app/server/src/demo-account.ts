export type DemoAccount = Readonly<{
  email: string;
  password: string;
}>;

export const isDemoEnabled = () => process.env["NODE_ENV"] !== "production";

// Development-only demo account so a person can try sign-in in one click; disabled in production.
export const demoAccount: DemoAccount = {
  email: "admin@example.com",
  password: "password123",
};

// Creates the demo account in the app's own account store on first run and leaves it as it is after.
// Its password is in the repository, so the app started for real (`bun run start`, which sets
// NODE_ENV=production) never gets one.
export async function seedDemoAccount(accounts: {
  has: (email: string) => boolean | Promise<boolean>;
  create: (account: DemoAccount) => unknown;
}) {
  if (!isDemoEnabled()) return;
  if (!(await accounts.has(demoAccount.email)))
    await accounts.create(demoAccount);
}
