import { useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { loginSchema, registerSchema } from "@sodapop/shared";
import { SaddleCloth } from "../components/horse.tsx";
import { Page, useTitle } from "../components/Layout.tsx";
import { check, MARK_PROBLEMS, useFormErrors } from "../components/member/forms.ts";
import { homeFor, safeNext, withNext } from "../components/member/next.ts";
import { PasswordField } from "../components/member/PasswordField.tsx";
import { SampleLogins } from "../components/member/SampleLogins.tsx";
import { Button, cx, ErrorNotice, Notice, PageLoading, TextField } from "../components/ui.tsx";
import { fieldErrors } from "../lib/api.ts";
import { useRegister, useSession, useSignIn } from "../lib/session.tsx";

/** The `next` part of the address, if it is safe to follow. */
function useNext(): string | null {
  const [params] = useSearchParams();
  return safeNext(params.get("next"));
}

function Card({ eyebrow, title, intro, children }: { eyebrow: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <div className="sheet p-6 shadow-sheet sm:p-8">
      <p className="eyebrow text-cherry">{eyebrow}</p>
      <h1 className="mt-2 text-4xl leading-tight font-semibold">{title}</h1>
      {intro && <p className="mt-2 leading-relaxed text-ink-soft">{intro}</p>}
      {children}
    </div>
  );
}

const hasFieldErrors = (error: unknown) => Object.keys(fieldErrors(error)).length > 0;

export function Login() {
  useTitle("Sign in");
  const { ready, user, managesStable, platform } = useSession();
  const next = useNext();
  const signIn = useSignIn();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  /** The sample account being signed in with one click, if any. */
  const [sample, setSample] = useState<string | null>(null);
  /** True once a sample email was filled in and the visitor has to type its password. */
  const [filled, setFilled] = useState(false);
  const { form, errors, begin, touch } = useFormErrors(signIn.error);

  if (!ready) return <PageLoading />;
  if (user) return <Navigate to={next ?? homeFor(user, managesStable, platform.practiceMarket)} replace />;

  const samples = platform.demoMode ? platform.demoLogins : [];

  function submit(event: FormEvent) {
    event.preventDefault();
    const checked = check(loginSchema, { email: email.trim(), password });
    begin(checked.ok ? {} : checked.fields);
    if (checked.ok) signIn.mutate(checked.data);
  }

  function pickSample(sampleEmail: string) {
    setEmail(sampleEmail);
    touch("email");
    if (platform.demoPassword) {
      begin();
      setSample(sampleEmail);
      signIn.mutate({ email: sampleEmail, password: platform.demoPassword }, { onSettled: () => setSample(null) });
      return;
    }
    setPassword("");
    setFilled(true);
    form.current?.querySelector<HTMLInputElement>('input[name="password"]')?.focus();
  }

  return (
    <Page>
      <div
        className={cx(
          "mx-auto grid items-start gap-8",
          samples.length > 0 ? "max-w-4xl lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]" : "max-w-md",
        )}
      >
        <Card eyebrow="Members" title="Sign in" intro={next ? "Sign in to carry on where you left off." : undefined}>
          <form ref={form} onSubmit={submit} noValidate className={`mt-6 space-y-4 ${MARK_PROBLEMS}`}>
            <TextField
              label="Email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              error={errors.email}
              onChange={(value) => {
                setEmail(value);
                touch("email");
              }}
            />
            <PasswordField
              label="Password"
              name="password"
              autoComplete="current-password"
              value={password}
              error={errors.password}
              hint={filled ? "The password for the sample accounts was shared privately. Type it here." : undefined}
              onChange={(value) => {
                setPassword(value);
                touch("password");
              }}
            />
            {signIn.error && !hasFieldErrors(signIn.error) ? <ErrorNotice error={signIn.error} /> : null}
            <Button type="submit" size="lg" className="w-full" busy={signIn.isPending && sample === null} disabled={sample !== null}>
              Sign in
            </Button>
          </form>
          <p className="mt-6 border-t border-dashed border-rule pt-5 text-sm leading-relaxed text-ink-soft">
            New here?{" "}
            <Link to={withNext("/register", next)} className="font-semibold text-turf hover:underline">
              Create an account
            </Link>
            . It is free, and you can look at every horse without one.
          </p>
        </Card>

        {samples.length > 0 && (
          <SampleLogins
            logins={samples}
            oneClick={platform.demoPassword !== null}
            busyEmail={sample}
            disabled={signIn.isPending}
            onPick={pickSample}
          />
        )}
      </div>
    </Page>
  );
}

const STEPS: { title: string; text: string }[] = [
  { title: "Create an account", text: "It is free and commits you to nothing." },
  {
    title: "Reserve shares in a horse",
    text: "You confirm six plain statements about the risks. Nothing is charged when you reserve.",
  },
  {
    title: "SodaPop confirms who you are",
    text: "The identity check has to be done before a stable can record a payment from you.",
  },
  {
    title: "Pay the stable",
    text: "When the stable records your payment the shares are yours, and the horse's books open to you: every purse, every deduction, every bill.",
  },
];

export function Register() {
  useTitle("Create an account");
  const { ready, user, managesStable, platform } = useSession();
  const next = useNext();
  const register = useRegister();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { form, errors, begin, touch } = useFormErrors(register.error);

  if (!ready) return <PageLoading />;
  if (user) return <Navigate to={next ?? homeFor(user, managesStable, platform.practiceMarket)} replace />;

  function submit(event: FormEvent) {
    event.preventDefault();
    const checked = check(registerSchema, { fullName, email: email.trim(), password });
    begin(checked.ok ? {} : checked.fields);
    if (checked.ok) register.mutate(checked.data);
  }

  return (
    <Page>
      <div className="mx-auto grid max-w-4xl items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <Card eyebrow="Members" title="Create an account">
          {platform.demoMode && (
            <Notice tone="warning" className="mt-5" title="This site is showing sample data">
              You can create an account to try things out. Nothing here is for sale.
              {platform.demoLogins.length > 0 && (
                <>
                  {" "}
                  Or{" "}
                  <Link to={withNext("/login", next)} className="font-semibold underline">
                    try a sample account
                  </Link>
                  .
                </>
              )}
            </Notice>
          )}
          <form ref={form} onSubmit={submit} noValidate className={`mt-6 space-y-4 ${MARK_PROBLEMS}`}>
            <TextField
              label="Your name"
              name="name"
              autoComplete="name"
              maxLength={120}
              value={fullName}
              error={errors.fullName}
              hint="As it appears on your ID. Stables and SodaPop see it; other members do not."
              onChange={(value) => {
                setFullName(value);
                touch("fullName");
              }}
            />
            <TextField
              label="Email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={254}
              value={email}
              error={errors.email}
              onChange={(value) => {
                setEmail(value);
                touch("email");
              }}
            />
            <PasswordField
              label="Password"
              name="new-password"
              autoComplete="new-password"
              value={password}
              error={errors.password}
              hint="At least 10 characters. Three or four unrelated words work well."
              onChange={(value) => {
                setPassword(value);
                touch("password");
              }}
            />
            {register.error && !hasFieldErrors(register.error) ? <ErrorNotice error={register.error} /> : null}
            <Button type="submit" size="lg" className="w-full" busy={register.isPending}>
              Create account
            </Button>
          </form>
          <p className="mt-6 border-t border-dashed border-rule pt-5 text-sm leading-relaxed text-ink-soft">
            Already have an account?{" "}
            <Link to={withNext("/login", next)} className="font-semibold text-turf hover:underline">
              Sign in
            </Link>
            .
          </p>
        </Card>

        <section aria-labelledby="how-buying-works" className="lg:pt-8">
          <h2 id="how-buying-works" className="text-2xl leading-tight font-semibold">
            From an account to a share of a horse
          </h2>
          <ol className="mt-6 space-y-6">
            {STEPS.map((step, index) => (
              <li key={step.title} className="flex gap-4">
                <SaddleCloth number={index + 1} />
                <div>
                  <p className="font-semibold">{step.title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-ink-soft">{step.text}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-8 border-t border-rule pt-5 text-sm leading-relaxed text-ink-soft">
            Most racehorses earn less than they cost to keep, and you can lose everything you put in.{" "}
            <Link to="/risks" className="font-semibold text-turf hover:underline">
              Read the risks first
            </Link>
            . Listing a horse of your own?{" "}
            <Link to="/owners" className="font-semibold text-turf hover:underline">
              See how it works for stables
            </Link>
            .
          </p>
        </section>
      </div>
    </Page>
  );
}
