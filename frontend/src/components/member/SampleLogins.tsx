import { ArrowRight } from "lucide-react";
import { Spinner } from "../ui.tsx";

/**
 * Shown on the sign-in page while the site holds sample data: the made-up
 * accounts a visitor can look around with.
 */
export function SampleLogins({
  logins,
  oneClick,
  busyEmail,
  disabled,
  onPick,
}: {
  logins: readonly { email: string; label: string }[];
  /** True when picking an account signs in at once; false when it only fills in the email. */
  oneClick: boolean;
  /** The account being signed in right now, if any. */
  busyEmail: string | null;
  disabled?: boolean;
  onPick: (email: string) => void;
}) {
  return (
    <section aria-labelledby="sample-accounts" className="rounded-lg border border-gold/45 bg-gold-soft/50 p-5 sm:p-6">
      <p className="eyebrow text-gold">Sample data</p>
      <h2 id="sample-accounts" className="mt-1.5 text-2xl leading-tight font-semibold">
        Try a sample account
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-soft">
        {oneClick
          ? "Each of these is a made-up person. Pick one to sign in as them and look around. Nothing you do here involves real money."
          : "Each of these is a made-up person. Pick one to fill in its email, then type the password you were given."}
      </p>
      <ul className="mt-4 space-y-2">
        {logins.map((login) => {
          const busy = busyEmail === login.email;
          return (
            <li key={login.email}>
              <button
                type="button"
                onClick={() => onPick(login.email)}
                disabled={disabled || busyEmail !== null}
                aria-busy={busy || undefined}
                className="group flex w-full cursor-pointer items-center gap-3 rounded-md border border-ink/20 bg-card px-4 py-3 text-left transition-colors hover:border-ink/60 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="min-w-0 flex-1">
                  <span className="block leading-snug font-semibold">{login.label}</span>
                  <span className="figure mt-0.5 block truncate text-xs text-ink-faint">{login.email}</span>
                </span>
                {busy ? (
                  <Spinner label="Signing in" />
                ) : (
                  <ArrowRight className="size-4 shrink-0 text-turf transition-transform group-hover:translate-x-0.5" aria-hidden />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
