import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { KeyRound } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  ACCREDITATION_STATUSES,
  changePasswordSchema,
  KYC_STATUSES,
  profileSchema,
  type AccreditationStatus,
  type ChangePasswordInput,
  type KycStatus,
  type ProfileInput,
  type SessionDto,
  type UserDto,
} from "@sodapop/shared";
import { Page, PageHeader, useTitle } from "../components/Layout.tsx";
import { check, MARK_PROBLEMS, useFormErrors } from "../components/member/forms.ts";
import { PasswordField } from "../components/member/PasswordField.tsx";
import { Programs } from "../components/member/Programs.tsx";
import { countryOptions, placeLine, usStateOptions } from "../components/member/places.ts";
import { AccreditationBadge, KycBadge, kycMeaning } from "../components/member/status.tsx";
import { StatusList } from "../components/member/StatusList.tsx";
import { Badge, Button, Checkbox, cx, ErrorNotice, Notice, SelectField, TextField } from "../components/ui.tsx";
import { api, fieldErrors } from "../lib/api.ts";
import { formatDate } from "../lib/format.ts";
import { useSave, useSession, useSignOut } from "../lib/session.tsx";

const hasFieldErrors = (error: unknown) => Object.keys(fieldErrors(error)).length > 0;

/** Saving the profile answers with the new session, which replaces the old one straight away. */
function useSaveProfile() {
  const queryClient = useQueryClient();
  return useSave(async (input: ProfileInput) => {
    const session = await api.patch<SessionDto>("/me", input);
    queryClient.setQueryData(["session"], session);
    return session;
  });
}

function Card({ id, title, badge, children }: { id: string; title: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="sheet scroll-mt-24 p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={`${id}-title`} className="text-2xl leading-tight font-semibold">
          {title}
        </h2>
        {badge}
      </div>
      {children}
    </section>
  );
}

/** A short question and its answer, side by side on a wide screen. */
function Explain({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-1 border-t border-dashed border-rule py-4 first:border-t-0 first:pt-0 last:pb-0 sm:grid-cols-[11rem_minmax(0,1fr)]">
      <dt className="text-sm font-semibold">{term}</dt>
      <dd className="text-sm leading-relaxed text-ink-soft">{children}</dd>
    </div>
  );
}

// --- details --------------------------------------------------------------------------------

function DetailsForm({ user }: { user: UserDto }) {
  const save = useSaveProfile();
  const [fullName, setFullName] = useState(user.fullName);
  const [country, setCountry] = useState(user.country ?? "");
  const [region, setRegion] = useState(user.region ?? "");
  const [phone, setPhone] = useState(user.phone ?? "");
  const [saved, setSaved] = useState(false);
  const { form, errors, begin, touch } = useFormErrors(save.error);

  const countries = useMemo(() => {
    const all = countryOptions();
    return country && !all.some((option) => option.value === country) ? [...all, { value: country, label: country }] : all;
  }, [country]);

  const edit = (name: string, set: (value: string) => void) => (value: string) => {
    set(value);
    touch(name);
    setSaved(false);
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    // The accredited answer has its own form below, so it is left out and stays as it is.
    const checked = check(profileSchema, { fullName, country, region, phone });
    begin(checked.ok ? {} : checked.fields);
    if (!checked.ok) return;
    save.mutate(checked.data, {
      onSuccess: (session) => {
        if (session.user) {
          setFullName(session.user.fullName);
          setCountry(session.user.country ?? "");
          setRegion(session.user.region ?? "");
          setPhone(session.user.phone ?? "");
        }
        setSaved(true);
      },
    });
  }

  return (
    <Card id="details" title="Your details">
      <form ref={form} onSubmit={submit} noValidate className={`mt-5 grid gap-x-5 gap-y-4 sm:grid-cols-2 ${MARK_PROBLEMS}`}>
        <TextField
          className="sm:col-span-2"
          label="Your name"
          name="name"
          autoComplete="name"
          maxLength={120}
          value={fullName}
          error={errors.fullName}
          hint="As it appears on your ID. Stables and SodaPop see it; other members do not."
          onChange={edit("fullName", setFullName)}
        />
        <SelectField
          label="Country you live in"
          name="country"
          autoComplete="country"
          optional
          value={country}
          error={errors.country}
          options={countries}
          onChange={(value) => {
            // A state or province belongs to one country, so it does not carry over to another.
            if (value !== country) edit("region", setRegion)("");
            edit("country", setCountry)(value);
          }}
        />
        {country === "US" ? (
          <SelectField
            label="State"
            name="region"
            autoComplete="address-level1"
            optional
            value={region}
            error={errors.region}
            options={usStateOptions(region)}
            onChange={edit("region", setRegion)}
          />
        ) : (
          <TextField
            label="State, province or region"
            name="region"
            autoComplete="address-level1"
            optional
            maxLength={60}
            value={region}
            error={errors.region}
            onChange={edit("region", setRegion)}
          />
        )}
        <TextField
          label="Phone"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          optional
          maxLength={30}
          value={phone}
          error={errors.phone}
          hint="Only for SodaPop to reach you about your account."
          onChange={edit("phone", setPhone)}
        />
        <div>
          <p className="mb-1.5 text-sm font-semibold">Email</p>
          <p className="rounded-md border border-rule bg-paper px-3 py-2 text-[0.95rem] break-all text-ink-soft">{user.email}</p>
          <p className="mt-1.5 text-sm leading-snug text-ink-faint">You sign in with this. It cannot be changed here.</p>
        </div>

        {save.error && !hasFieldErrors(save.error) ? <ErrorNotice error={save.error} className="sm:col-span-2" /> : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:col-span-2">
          <Button type="submit" busy={save.isPending}>
            Save details
          </Button>
          <p role="status" className="text-sm font-semibold text-turf-deep">
            {saved ? "Saved." : ""}
          </p>
        </div>
      </form>
    </Card>
  );
}

// --- identity check -------------------------------------------------------------------------

const KYC_ORDER: KycStatus[] = ["not_started", "pending", "verified", "rejected"];

const KYC_TEXT: Record<KycStatus, string> = {
  not_started: "SodaPop has not checked who you are yet.",
  pending: "SodaPop has your documents and is checking them.",
  verified: "SodaPop has confirmed who you are. A stable can record your payment.",
  rejected: "What SodaPop received was not enough to confirm who you are.",
};

function IdentityCheck({ user, demoMode }: { user: UserDto; demoMode: boolean }) {
  return (
    <Card id="identity" title="Identity check" badge={<KycBadge status={user.kycStatus} />}>
      <p className="mt-3 max-w-2xl leading-relaxed">{kycMeaning(user.kycStatus)}</p>

      <div className="mt-5">
        <StatusList
          label={`The identity check reads one of these. Yours reads ${KYC_STATUSES[user.kycStatus]}.`}
          current={user.kycStatus}
          items={KYC_ORDER.map((status) => ({ key: status, badge: <KycBadge status={status} />, text: KYC_TEXT[status] }))}
        />
      </div>

      <dl className="mt-6">
        <Explain term="Who sets it">
          SodaPop staff, after checking your identity documents. You cannot change it yourself, and neither can a stable. There
          is nothing to upload on this page.
        </Explain>
        <Explain term="Why it is needed">
          A stable takes real money for its shares. Before it can record a payment from you, SodaPop has to know who you are.
          That protects you, the stable and the other owners, and it is part of the rules against money laundering that anyone
          selling shares has to follow.
        </Explain>
        <Explain term="What you can do before then">
          Look at every horse and its books, and reserve shares. Reserving costs nothing. The reservation waits while the check
          is done.
        </Explain>
      </dl>

      {demoMode && (
        <Notice tone="warning" className="mt-5" title="On this sample site nobody's documents are checked">
          To see the rest of the steps, sign in with the SodaPop staff sample account and set a member's identity check on the
          review desk.
        </Notice>
      )}
    </Card>
  );
}

// --- accredited status ------------------------------------------------------------------------

const ACCREDITATION_ORDER: AccreditationStatus[] = ["not_provided", "self_certified", "verified"];

const ACCREDITATION_TEXT: Record<AccreditationStatus, string> = {
  not_provided: "You have not said. You can reserve shares in any offering that is open to all members.",
  self_certified:
    "Your own statement that you meet the test. Enough for offerings limited to accredited members, except those made under Rule 506(c).",
  verified:
    "SodaPop has checked your documents. Needed for offerings made under Rule 506(c), where the law makes the seller check and not just take your word.",
};

function AccreditedStatus({ user }: { user: UserDto }) {
  const save = useSaveProfile();
  const verified = user.accreditationStatus === "verified";
  const current = user.accreditationStatus !== "not_provided";
  const [certified, setCertified] = useState(current);
  const [saved, setSaved] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    // Sent with the details as they were last saved, so this never saves a half-edited form above.
    save.mutate(
      {
        fullName: user.fullName,
        country: user.country,
        region: user.region,
        phone: user.phone,
        accreditationSelfCertified: certified,
      },
      {
        onSuccess: (session) => {
          if (session.user) setCertified(session.user.accreditationStatus !== "not_provided");
          setSaved(true);
        },
      },
    );
  }

  return (
    <Card id="accredited" title="Accredited status" badge={<AccreditationBadge status={user.accreditationStatus} />}>
      <p className="mt-3 max-w-2xl leading-relaxed">
        Most offerings are open to every member. Some can only be sold to people U.S. law calls accredited. You need this
        section only if you want shares in one of those.
      </p>

      <div className="mt-5 rounded-md bg-paper px-4 py-4 sm:px-5">
        <h3 className="text-base font-semibold">What accredited means in the United States</h3>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">You are accredited if any one of these is true.</p>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed marker:text-ink-faint">
          <li>
            <strong className="font-semibold">Income.</strong> You earned more than $200,000 in each of the last two years, or
            more than $300,000 together with your spouse or partner, and you expect the same this year.
          </li>
          <li>
            <strong className="font-semibold">Net worth.</strong> You are worth more than $1 million, alone or together with
            your spouse or partner, not counting the home you live in.
          </li>
          <li>
            <strong className="font-semibold">Licence.</strong> You hold a Series 7, Series 65 or Series 82 licence in good
            standing.
          </li>
        </ul>
        <p className="mt-3 text-sm leading-relaxed text-ink-faint">
          This is the short version of the test in SEC Rule 501, which also covers some companies and trusts. If you are not
          sure, ask a lawyer or an accountant before you answer.
        </p>
      </div>

      <div className="mt-5">
        <StatusList
          label={`Your accredited status reads one of these. Yours reads ${ACCREDITATION_STATUSES[user.accreditationStatus]}.`}
          current={user.accreditationStatus}
          items={ACCREDITATION_ORDER.map((status) => ({
            key: status,
            badge: <AccreditationBadge status={status} />,
            text: ACCREDITATION_TEXT[status],
          }))}
        />
      </div>

      {verified ? (
        <Notice tone="success" className="mt-5">
          SodaPop has verified your accredited status from your documents. There is nothing to do here.
        </Notice>
      ) : (
        <form onSubmit={submit} className="mt-5 border-t border-dashed border-rule pt-5">
          <Checkbox
            checked={certified}
            onChange={(value) => {
              setCertified(value);
              setSaved(false);
            }}
          >
            <span className="font-semibold text-ink">I meet the U.S. definition of accredited set out above.</span>
            <span className="mt-1 block text-ink-soft">
              Stables rely on this statement. Leave the box empty if you are not sure. You can take it back at any time.
            </span>
          </Checkbox>
          <ErrorNotice error={save.error} className="mt-4" />
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button type="submit" variant="secondary" busy={save.isPending} disabled={certified === current && !save.isPending}>
              Save my answer
            </Button>
            <p role="status" className="text-sm font-semibold text-turf-deep">
              {saved && certified === current ? (current ? "Saved. Your status now reads Self-certified." : "Saved. Your statement was withdrawn.") : ""}
            </p>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-ink-faint">
            Verified is set by SodaPop staff after they have checked documents such as tax filings, account statements or a
            letter from a lawyer or accountant. There is nothing to upload on this page.
          </p>
        </form>
      )}
    </Card>
  );
}

// --- password -----------------------------------------------------------------------------------

function PasswordForm({ email }: { email: string }) {
  const change = useSave((input: ChangePasswordInput) => api.post<{ ok: true }>("/auth/password", input));
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [changed, setChanged] = useState(false);
  const { form, errors, begin, touch } = useFormErrors(change.error);

  function submit(event: FormEvent) {
    event.preventDefault();
    setChanged(false);
    const checked = check(changePasswordSchema, { currentPassword, newPassword });
    begin(checked.ok ? {} : checked.fields);
    if (!checked.ok) return;
    change.mutate(checked.data, {
      onSuccess: () => {
        setCurrentPassword("");
        setNewPassword("");
        setChanged(true);
      },
    });
  }

  return (
    <Card id="password" title="Password">
      <form ref={form} onSubmit={submit} noValidate className={`mt-5 grid max-w-md gap-4 ${MARK_PROBLEMS}`}>
        {/* Password managers file the new password under this name. */}
        <input type="text" name="username" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />
        <PasswordField
          label="Current password"
          name="current-password"
          autoComplete="current-password"
          value={currentPassword}
          error={errors.currentPassword}
          onChange={(value) => {
            setCurrentPassword(value);
            touch("currentPassword");
            setChanged(false);
          }}
        />
        <PasswordField
          label="New password"
          name="new-password"
          autoComplete="new-password"
          value={newPassword}
          error={errors.newPassword}
          hint="At least 10 characters. Three or four unrelated words work well."
          onChange={(value) => {
            setNewPassword(value);
            touch("newPassword");
            setChanged(false);
          }}
        />
        {change.error && !hasFieldErrors(change.error) ? <ErrorNotice error={change.error} /> : null}
        <div>
          <Button type="submit" busy={change.isPending}>
            Change password
          </Button>
        </div>
      </form>
      <div role="status">
        {changed && (
          <Notice tone="success" className="mt-5 max-w-md">
            Your password was changed. Every other device that was signed in has been signed out.
          </Notice>
        )}
      </div>
    </Card>
  );
}

// --- the page -------------------------------------------------------------------------------------

/** The parts of the settings, one on screen at a time. The address says which: /account#programs. */
const SECTIONS = ["details", "identity", "accredited", "password", "programs"] as const;
type SectionId = (typeof SECTIONS)[number];

function sectionFrom(hash: string): SectionId | null {
  const asked = hash.slice(1);
  return (SECTIONS as readonly string[]).includes(asked) ? (asked as SectionId) : null;
}

function Summary({ user, managesStable, section }: { user: UserDto; managesStable: boolean; section: SectionId }) {
  const signOut = useSignOut();
  const navigate = useNavigate();
  const place = placeLine(user.country, user.region);
  const jump = (id: SectionId) =>
    cx(
      "flex items-center justify-between gap-3 rounded-md px-2 py-2 font-semibold hover:bg-term-raised",
      id === section ? "bg-term-raised text-ink" : "text-ink-soft hover:text-ink",
    );
  const current = (id: SectionId) => (id === section ? ("page" as const) : undefined);

  return (
    <aside aria-label="Account summary" className="sheet p-5 lg:sticky lg:top-24">
      <p className="font-display text-xl leading-tight font-semibold">{user.fullName}</p>
      <p className="mt-1 text-sm break-all text-ink-soft">{user.email}</p>
      <p className="mt-1 text-sm text-ink-faint">
        Member since {formatDate(user.createdAt)}
        {place ? ` · ${place}` : ""}
      </p>
      {(user.role === "admin" || managesStable) && (
        <p className="mt-3 flex flex-wrap gap-2">
          {user.role === "admin" && <Badge tone="ink">SodaPop staff</Badge>}
          {managesStable && <Badge>Manages a stable</Badge>}
        </p>
      )}

      <nav aria-label="Settings" className="mt-4 space-y-0.5 border-t border-dashed border-rule pt-3 text-sm">
        <Link to="#details" aria-current={current("details")} className={jump("details")}>
          Your details
        </Link>
        <Link to="#identity" aria-current={current("identity")} className={jump("identity")}>
          Identity check <KycBadge status={user.kycStatus} />
        </Link>
        <Link to="#accredited" aria-current={current("accredited")} className={jump("accredited")}>
          Accredited status <AccreditationBadge status={user.accreditationStatus} />
        </Link>
        <Link to="#password" aria-current={current("password")} className={jump("password")}>
          Password
        </Link>
        <Link to="#programs" aria-current={current("programs")} className={jump("programs")}>
          <span className="flex items-center gap-2">
            <KeyRound className="size-4 text-turf" aria-hidden /> API and assistants
          </span>
        </Link>
      </nav>

      <div className="mt-3 space-y-1 border-t border-dashed border-rule pt-3 text-sm">
        <Link to="/portfolio" className="block px-1 py-1.5 font-semibold text-turf hover:underline">
          My shares
        </Link>
        <Link to="/licences" className="block px-1 py-1.5 font-semibold text-turf hover:underline">
          Owner's licences
        </Link>
        {managesStable && (
          <Link to="/office" className="block px-1 py-1.5 font-semibold text-turf hover:underline">
            Stable office
          </Link>
        )}
        {user.role === "admin" && (
          <Link to="/admin" className="block px-1 py-1.5 font-semibold text-turf hover:underline">
            Review desk
          </Link>
        )}
      </div>

      <div className="mt-4 border-t border-dashed border-rule pt-4">
        <Button
          variant="secondary"
          className="w-full"
          busy={signOut.isPending}
          onClick={() => signOut.mutate(undefined, { onSuccess: () => navigate("/") })}
        >
          Sign out
        </Button>
        <ErrorNotice error={signOut.error} className="mt-3" />
      </div>
    </aside>
  );
}

export function Account() {
  useTitle("Account settings");
  const { user, managesStable, platform } = useSession();
  const { hash } = useLocation();
  const asked = sectionFrom(hash);
  const section = asked ?? "details";

  // A link such as /account#programs, and a choice from the list, land on that part of the settings.
  useEffect(() => {
    if (asked) document.getElementById(asked)?.scrollIntoView({ block: "start" });
  }, [asked]);

  if (!user) return null;

  return (
    <Page>
      <PageHeader eyebrow="Your account" title="Account settings">
        <p>
          Your details, where your checks with SodaPop stand, your password, and the keys and connections that let programs and
          assistants trade for you.
        </p>
      </PageHeader>
      <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[18.5rem_minmax(0,1fr)]">
        <Summary user={user} managesStable={managesStable} section={section} />
        <div className="min-w-0">
          {section === "details" && <DetailsForm user={user} />}
          {section === "identity" && <IdentityCheck user={user} demoMode={platform.demoMode} />}
          {section === "accredited" && <AccreditedStatus user={user} />}
          {section === "password" && <PasswordForm email={user.email} />}
          {section === "programs" && (
            <Card id="programs" title="API and assistants">
              <Programs practiceMarket={platform.practiceMarket} />
            </Card>
          )}
        </div>
      </div>
    </Page>
  );
}
