/** The sample accounts created with the demo data. */

export const DEV_DEMO_PASSWORD = "sodapop-demo-2026";

export const DEMO_ACCOUNTS = {
  admin: "admin@sodapop.test",
  stable: "stable@sodapop.test",
  secondStable: "barn@sodapop.test",
  member: "member@sodapop.test",
} as const;

/** Offered on the sign-in page while the site is showing sample data. */
export const DEMO_LOGINS: { email: string; label: string }[] = [
  { email: DEMO_ACCOUNTS.member, label: "A member who owns shares in three horses" },
  { email: DEMO_ACCOUNTS.stable, label: "The owner of Cherry Fizz Racing, a stable with horses listed" },
  { email: DEMO_ACCOUNTS.secondStable, label: "The owner of Root Beer Stables, with an offering open" },
  { email: DEMO_ACCOUNTS.admin, label: "SodaPop staff, who review listings and verify members" },
];
