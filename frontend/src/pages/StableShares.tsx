/**
 * A stable's offering of shares in itself, as an invited member sees it: what
 * a share is a share of, the stable's record, the terms and the fee in
 * percent and dollars, and the box to reserve. Reached only through the
 * stable's invitation link, or by members already let in.
 */

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Lock, MapPin, Minus, Plus } from "lucide-react";
import { Link, useLocation, useParams, useSearchParams } from "react-router";
import {
  INVESTOR_ELIGIBILITY,
  SECURITIES_PATHS,
  STABLE_SHARE_ACKNOWLEDGEMENT_KEYS,
  STABLE_SHARE_ACKNOWLEDGEMENTS,
  type StableFundDto,
} from "@sodapop/shared";
import { ProgressBar } from "../components/horse.tsx";
import { Page, useTitle } from "../components/Layout.tsx";
import { ReceiptLine, ReceiptTotal } from "../components/Receipt.tsx";
import { SilksIcon } from "../components/Silks.tsx";
import {
  feePerShareCents,
  StableFundStatusBadge,
  StableHorsesTable,
  StableRecordFacts,
  TermsSlip,
} from "../components/stableShares.tsx";
import { Badge, Button, buttonClass, Checkbox, cx, Dialog, ErrorNotice, LinkButton, Notice, PageLoading } from "../components/ui.tsx";
import { api, ApiError } from "../lib/api.ts";
import { calendarDateOf, count, daysUntil, formatDate, pct, percentOfHorse, plural, usd, usd2 } from "../lib/format.ts";
import { useSave, useSession } from "../lib/session.tsx";
import { NotFound } from "./NotFound.tsx";

function Section({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children?: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-28 border-t border-rule pt-10">
      <h2 id={`${id}-title`} className="text-3xl leading-tight font-semibold">
        {title}
      </h2>
      {intro && <div className="mt-3 max-w-2xl space-y-3 text-lg leading-relaxed text-ink-soft">{intro}</div>}
      {children && <div className="mt-6">{children}</div>}
    </section>
  );
}

function Prose({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="prose-plain mt-1.5 max-w-2xl text-ink-soft">{children}</p>
    </div>
  );
}

/** The most shares this viewer may still reserve: what is left, the stable's limit per member, and each horse's limit. */
function maxReservable(fund: StableFundDto): number {
  const left = Math.max(fund.terms.unitsOffered - fund.unitsTaken, 0);
  return Math.max(Math.min(left, fund.viewer.room?.units ?? left), 0);
}

function Quantity({ value, max, onChange }: { value: number; max: number; onChange: (value: number) => void }) {
  const clamp = (next: number) => Math.max(1, Math.min(max, Math.round(next) || 1));
  const stepper =
    "flex size-11 cursor-pointer items-center justify-center text-ink hover:bg-paper-deep disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <div className="flex items-stretch overflow-hidden rounded-md border border-ink/30 bg-card">
      <button type="button" className={stepper} onClick={() => onChange(clamp(value - 1))} disabled={value <= 1} aria-label="One share fewer">
        <Minus className="size-4" aria-hidden />
      </button>
      <input
        aria-label="Number of shares"
        inputMode="numeric"
        className="figure w-full min-w-0 border-x border-rule bg-transparent text-center text-lg font-medium outline-none focus:bg-paper"
        value={value}
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, "");
          onChange(digits === "" ? 1 : clamp(Number(digits)));
        }}
      />
      <button type="button" className={stepper} onClick={() => onChange(clamp(value + 1))} disabled={value >= max} aria-label="One share more">
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}

function ConfirmDialog({ fund, units, open, onClose }: { fund: StableFundDto; units: number; open: boolean; onClose: () => void }) {
  const { user, platform } = useSession();
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState<{ units: number; totalCents: number } | null>(null);
  const reserve = useSave((input: { units: number; acknowledgements: string[] }) =>
    api.post<{ id: string; totalCents: number }>(`/stable-shares/${fund.id}/reservations`, input),
  );
  const allAccepted = STABLE_SHARE_ACKNOWLEDGEMENT_KEYS.every((key) => accepted.has(key));
  const totalCents = units * fund.terms.unitPriceCents;

  const close = () => {
    onClose();
    setAccepted(new Set());
    setDone(null);
    reserve.reset();
  };

  if (done) {
    return (
      <Dialog open={open} onClose={close} title="Your shares are reserved">
        <p className="leading-relaxed">
          {plural(done.units, "share")} in <strong>{fund.stable.name}</strong> {done.units === 1 ? "is" : "are"} held for you:{" "}
          <span className="figure font-medium">{usd2(done.totalCents)}</span>.
        </p>
        <p className="mt-3 leading-relaxed text-ink-soft">
          Nothing has been charged. The stable will send you payment instructions, and the shares become yours when it confirms
          your payment. You can cancel the reservation any time before that, under My shares.
        </p>
        {user && user.kycStatus !== "verified" && platform.requireKycToFund && (
          <Notice tone="warning" className="mt-4" title="One more thing">
            SodaPop has to verify your identity before a payment can be confirmed. See your account for where that stands.
          </Notice>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={close}>
            Stay on this page
          </Button>
          <LinkButton to="/portfolio">See my shares</LinkButton>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onClose={close} title="Before you reserve">
      <div className="rounded-md bg-paper px-4 py-3">
        <ReceiptLine
          label={`${plural(units, "share")} in ${fund.stable.name}`}
          detail={`${percentOfHorse((units / fund.terms.unitsTotal) * 100)} of the stable, at ${usd(fund.terms.unitPriceCents)} a share`}
          amountCents={totalCents}
          strong
        />
      </div>
      <p className="mt-5 text-sm font-semibold">Please confirm each of these.</p>
      <div className="mt-3 space-y-3">
        {STABLE_SHARE_ACKNOWLEDGEMENTS.map((statement) => (
          <Checkbox
            key={statement.key}
            checked={accepted.has(statement.key)}
            onChange={(checked) => {
              const next = new Set(accepted);
              if (checked) next.add(statement.key);
              else next.delete(statement.key);
              setAccepted(next);
            }}
          >
            {statement.text}
          </Checkbox>
        ))}
      </div>
      <p className="mt-5 text-sm leading-relaxed text-ink-faint">
        Reserving does not charge you. The stable will send payment instructions, and the shares are yours when it confirms your
        payment.
      </p>
      <ErrorNotice error={reserve.error} className="mt-4" />
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button variant="secondary" onClick={close}>
          Not now
        </Button>
        <Button
          disabled={!allAccepted}
          busy={reserve.isPending}
          onClick={() =>
            reserve.mutate(
              { units, acknowledgements: [...accepted] },
              { onSuccess: (result) => setDone({ units, totalCents: result.totalCents }) },
            )
          }
        >
          Reserve {plural(units, "share")}
        </Button>
      </div>
    </Dialog>
  );
}

function ReserveBox({ fund, units, onUnits }: { fund: StableFundDto; units: number; onUnits: (units: number) => void }) {
  const { ready, user } = useSession();
  const location = useLocation();
  const [confirming, setConfirming] = useState(false);
  const { terms, viewer } = fund;
  const live = fund.status === "live";
  const max = maxReservable(fund);
  const chosen = Math.max(Math.min(units, max), 0);
  const taken = fund.unitsTaken;
  const closesIn = terms.closesOn ? daysUntil(terms.closesOn) : null;

  let blocked: { title: string; body: string; link?: { to: string; label: string } } | null = null;
  if (viewer.canManage) {
    blocked = {
      title: user?.role === "admin" ? "You are viewing this as SodaPop staff" : "This is your stable's offering",
      body: "Reservations, owners and the stable's account are in the stable office.",
      link: { to: `/office/stables/${fund.stable.id}/shares`, label: "Open the stable office" },
    };
  } else if (!live) {
    blocked =
      fund.status === "active"
        ? { title: "This offering has closed", body: "The shares were issued when it closed. There is no market for them." }
        : { title: "Not open for reservations", body: "The stable cannot take reservations for these shares right now." };
  } else if (taken >= terms.unitsOffered) {
    blocked = { title: "Every share is reserved", body: "Shares can come free if a reservation is cancelled before it is paid." };
  } else if (user && fund.investorEligibility === "accredited_only") {
    if (fund.securitiesPath === "reg_d_506c" && user.accreditationStatus !== "verified") {
      blocked = {
        title: "Verified accredited investors only",
        body: "The law these shares are offered under requires SodaPop to verify that you are an accredited investor before you can take part.",
        link: { to: "/account", label: "See my account" },
      };
    } else if (user.accreditationStatus === "not_provided") {
      blocked = {
        title: "Accredited investors only",
        body: "Confirm in your account that you are an accredited investor to reserve shares in this stable.",
        link: { to: "/account", label: "Go to my account" },
      };
    }
  }
  if (!blocked && user && max <= 0) {
    blocked = {
      title: "You have reached the limit",
      body: viewer.room ? `You cannot reserve more: that would go past ${viewer.room.reason}.` : "You cannot reserve more shares in this stable.",
    };
  }

  const percentOfStable = (chosen / terms.unitsTotal) * 100;
  return (
    <aside className="sheet overflow-hidden shadow-sheet" aria-label="Reserve shares in the stable">
      <div className="border-b border-rule bg-paper/60 px-5 py-4">
        <p className="eyebrow text-turf">{live ? "Shares available" : "Shares in the stable"}</p>
        <p className="mt-1.5">
          <span className="figure text-3xl font-medium">{usd(terms.unitPriceCents)}</span>
          <span className="text-ink-faint"> a share · {percentOfHorse(100 / terms.unitsTotal)} of the stable</span>
        </p>
        {live && (
          <>
            <ProgressBar taken={taken} funded={fund.unitsFunded} total={terms.unitsOffered} className="mt-4" />
            <p className="mt-2 flex justify-between gap-3 text-sm text-ink-faint">
              <span>
                {count(taken)} of {count(terms.unitsOffered)} taken
              </span>
              {closesIn !== null && closesIn >= 0 && (
                <span title={formatDate(terms.closesOn)}>{closesIn === 0 ? "closes today" : `${closesIn} days left`}</span>
              )}
            </p>
          </>
        )}
      </div>

      <div className="px-5 py-5">
        {(viewer.unitsHeld > 0 || viewer.unitsReserved > 0) && (
          <Notice tone="success" className="mb-4">
            You have {viewer.unitsHeld > 0 && <strong>{plural(viewer.unitsHeld, "share")}</strong>}
            {viewer.unitsHeld > 0 && viewer.unitsReserved > 0 && " and "}
            {viewer.unitsReserved > 0 && <strong>{plural(viewer.unitsReserved, "share")} reserved or paid for</strong>}.{" "}
            {fund.status === "active" ? (
              <Link to={`/portfolio/stables/${fund.id}`} className="font-semibold underline">
                My statement
              </Link>
            ) : (
              <Link to="/portfolio" className="font-semibold underline">
                My shares
              </Link>
            )}
          </Notice>
        )}

        {blocked ? (
          <div>
            <p className="font-display text-lg font-semibold">{blocked.title}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{blocked.body}</p>
            {blocked.link && (
              <LinkButton to={blocked.link.to} variant="secondary" className="mt-4 w-full">
                {blocked.link.label}
              </LinkButton>
            )}
          </div>
        ) : (
          <>
            <div className="flex items-end justify-between gap-3">
              <label className="text-sm font-semibold">How many shares?</label>
              {user && viewer.room && <span className="text-xs text-ink-faint">up to {count(max)} for you</span>}
            </div>
            <div className="mt-2">
              <Quantity value={Math.max(chosen, 1)} max={Math.max(max, 1)} onChange={onUnits} />
            </div>
            {user && viewer.room && viewer.room.units === max && max < terms.unitsOffered - taken && (
              <p className="mt-2 text-xs leading-relaxed text-ink-faint">Limited by {viewer.room.reason}.</p>
            )}
            <div className="mt-5 space-y-2.5">
              <ReceiptLine label="Part of the stable" value={percentOfHorse(percentOfStable)} />
              {terms.feeBps > 0 && (
                <ReceiptLine
                  label="The stable's fee on these shares"
                  detail={`${pct(terms.feeBps)} a year of what you pay`}
                  value={`${usd2(feePerShareCents(terms.unitPriceCents, terms.feeBps) * Math.max(chosen, 1))} a year`}
                />
              )}
              <ReceiptTotal label="To pay now" amountCents={Math.max(chosen, 1) * terms.unitPriceCents} />
            </div>
            <div className="mt-5">
              {!ready ? (
                <div className={cx(buttonClass("primary", "lg", "w-full"), "opacity-50")}>&nbsp;</div>
              ) : user ? (
                <Button size="lg" className="w-full" onClick={() => setConfirming(true)}>
                  Reserve {plural(Math.max(chosen, 1), "share")}
                </Button>
              ) : (
                <LinkButton size="lg" className="w-full" to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}>
                  Sign in to reserve
                </LinkButton>
              )}
            </div>
            <p className="mt-3 text-center text-xs leading-relaxed text-ink-faint">
              A reservation holds your shares. Nothing is charged until the stable confirms your payment.
            </p>
          </>
        )}
      </div>

      {fund.investorEligibility === "accredited_only" && !blocked && (
        <p className="border-t border-rule bg-gold-soft/60 px-5 py-3 text-xs leading-relaxed">
          These shares are open to accredited investors only.
        </p>
      )}

      <ConfirmDialog fund={fund} units={Math.max(chosen, 1)} open={confirming} onClose={() => setConfirming(false)} />
    </aside>
  );
}

export function StableShares() {
  const { slug = "" } = useParams();
  const invite = useSearchParams()[0].get("invite");
  const query = useQuery({
    queryKey: ["stable-shares", slug, invite],
    queryFn: () => api.get<StableFundDto>(`/stables/${slug}/shares${invite ? `?invite=${encodeURIComponent(invite)}` : ""}`),
  });
  const fund = query.data;
  const { user } = useSession();
  useTitle(fund ? `Shares in ${fund.stable.name}` : "Shares in a stable");

  const [units, setUnits] = useState(10);
  useEffect(() => {
    if (!fund) return;
    const max = maxReservable(fund);
    setUnits(fund.status === "live" ? Math.max(1, Math.min(max, Math.round(fund.terms.unitsOffered / 40))) : Math.max(fund.viewer.unitsHeld, 1));
    // Reset only when a different offering is opened, not on every refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fund?.id]);

  if (query.isPending) return <PageLoading />;
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound what="That offering" />;
  if (!fund) {
    return (
      <Page narrow>
        <ErrorNotice error={query.error} />
      </Page>
    );
  }

  const { stable, terms, viewer } = fund;
  const live = fund.status === "live";
  const holding = viewer.unitsHeld > 0;
  const shownUnits = live ? Math.max(Math.min(units, Math.max(maxReservable(fund), 1)), 1) : holding ? viewer.unitsHeld : 10;
  const notOpenYet = fund.status === "draft" || fund.status === "in_review" || fund.status === "changes_requested";

  return (
    <Page className="pt-6 sm:pt-8">
      <Link to={`/stables/${stable.slug}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-soft hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> {stable.name}
      </Link>

      <header className="mt-5 grid items-center gap-x-10 gap-y-6 md:grid-cols-[13rem_1fr]">
        <div className="sheet flex aspect-square items-center justify-center bg-paper-deep/70 p-7 shadow-sheet">
          <SilksIcon silks={stable.silks} className="h-full w-auto drop-shadow-md" title={`The silks of ${stable.name}`} />
        </div>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <StableFundStatusBadge status={fund.status} />
            <Badge tone="ink">
              <Lock className="size-3" aria-hidden /> By invitation
            </Badge>
          </div>
          <p className="eyebrow mt-4 text-cherry">Shares in the stable</p>
          <h1 className="mt-2 text-4xl leading-[1.05] font-semibold sm:text-5xl">{stable.name}</h1>
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-ink-soft">
            {stable.location && (
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="size-4" aria-hidden /> {stable.location}
              </span>
            )}
            <span>
              {plural(fund.horses.length, "horse")} racing or on sale · {count(terms.unitsTotal)} shares at {usd(terms.unitPriceCents)}
            </span>
          </div>
          <p className="mt-4 max-w-2xl text-lg leading-relaxed">
            A share of the stable is a share of its part of each of its horses and of the money in its account. The stable
            chooses, runs and pays for the horses, and charges a yearly fee of{" "}
            <strong>{terms.feeBps === 0 ? "nothing" : `${pct(terms.feeBps)} of the money members paid in`}</strong> for doing it.
          </p>
        </div>
      </header>

      {viewer.canManage ? (
        <Notice tone="info" className="mt-8" title="These shares are offered by invitation">
          They are not on SodaPop's public list. Only people who open your invitation link, and members who already hold or have
          reserved shares, can see this page. The link is in the{" "}
          <Link to={`/office/stables/${stable.id}/shares`} className="font-semibold underline">
            stable office
          </Link>
          .
        </Notice>
      ) : (
        live && (
          <Notice tone="info" className="mt-8" title={`${stable.name} invited you to buy shares in the stable`}>
            These shares are not on SodaPop's public list. You are seeing them because the stable sent you its link, so please do
            not pass the link on.{" "}
            {user
              ? viewer.unitsHeld + viewer.unitsReserved === 0
                ? "Until you reserve, you will find this offering again under My shares."
                : null
              : "Sign in or create an account from this page and the offering will be kept under My shares, so you will not need the link again."}
          </Notice>
        )
      )}
      {notOpenYet && (
        <Notice tone="info" className="mt-8">
          This offering is not open yet. Only the stable and SodaPop can see it.
        </Notice>
      )}
      {fund.status === "active" && fund.closedAt && fund.closing && (
        <Notice tone="info" className="mt-8" title={`Closed ${formatDate(calendarDateOf(fund.closedAt))}`}>
          {plural(fund.members, "member")} bought {plural(fund.closing.unitsSold, "share")}, paying in{" "}
          {usd(fund.closing.paidInCents)}. The stable's principals hold the other {count(fund.closing.unitsKeptByPrincipals)}.
        </Notice>
      )}

      <div className="mt-2 grid items-start gap-x-12 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="order-2 min-w-0 space-y-12 pb-4 lg:order-1">
          <Section
            id="horses"
            title="What a share is a share of"
            intro={
              <>
                <p>
                  The stable keeps part of each horse it lists on SodaPop. These are the horses it holds part of today, and what{" "}
                  {holding ? `your ${plural(shownUnits, "share")}` : plural(shownUnits, "share")} in the stable come to in each.
                  While a horse's own shares are still on sale, the stable's part is the most it could end up with.
                </p>
              </>
            }
          >
            <StableHorsesTable
              horses={fund.horses}
              fundUnitsTotal={terms.unitsTotal}
              ownerUnits={shownUnits}
              ownerLabel={holding ? "Your part" : `${count(shownUnits)} shares come to`}
            />
            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-ink-faint">
              Purses and bills are what each horse has won and spent since its offering closed on SodaPop. Every horse's limit on
              shares per member counts what you own of it through the stable, as well as any shares you hold in it directly.
            </p>
          </Section>

          <Section
            id="spread"
            title="What owning part of several horses does"
            intro={
              <>
                <p>
                  It narrows the range of outcomes: one poor horse matters less, and so does one good one. It does not make a better
                  outcome more likely, and in racing the average horse earns less in purses than it costs to keep. A share in a
                  stable tends to do about as well as its horses taken together, less the stable's fee.
                </p>
                <p>
                  So judge the stable on its record: how its horses have run, and what they have won against what they have cost.{" "}
                  <Link to="/economics" className="font-semibold text-turf hover:underline">
                    How the money works in racing
                  </Link>
                </p>
              </>
            }
          >
            <div className="sheet p-5 sm:p-6">
              <p className="mb-5 text-sm font-semibold">
                The stable's record on SodaPop: every horse whose offering has closed, sold and retired ones included
              </p>
              <StableRecordFacts record={fund.record} />
            </div>
          </Section>

          <Section id="terms" title="The terms">
            <div className="grid items-start gap-x-10 gap-y-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <TermsSlip terms={terms} closing={fund.closing} />
              <div className="space-y-6">
                <Prose title="How the stable set the price">{terms.priceBasis}</Prose>
                <Prose title="What the money is for">{terms.useOfMoney}</Prose>
                {terms.riskNotes && <Prose title="Risks the stable points out">{terms.riskNotes}</Prose>}
              </div>
            </div>
          </Section>

          <Section
            id="fees"
            title="Fees are charged once"
            intro={
              <>
                <p>
                  Owners of each horse pay the stable its management fee on that horse. From the day these shares were issued, those
                  fees come into the stable's own account, so owners of the stable are not charged twice for the same work. The
                  stable's yearly fee on its own shares is the one in the terms above.
                </p>
                <p>
                  A horse's bills, such as the trainer's day rate, the vet and the farrier, are costs rather than fees. The stable pays
                  its part of them like any other owner, from its account.
                </p>
              </>
            }
          />

          <Section
            id="say"
            title="Who decides"
            intro={
              <>
                <p>
                  The stable chooses which horses it keeps, buys and sells, and how they are run. That is what its fee pays for. Owners
                  of the stable get its accounts and each horse's books, but no vote on any horse's races: the stable's part of a horse
                  goes with the trainer's view, and the owners who vote are those who bought into that horse directly.
                </p>
              </>
            }
          />

          <Section id="law" title="How these shares are offered">
            <dl className="grid max-w-2xl gap-x-8 gap-y-4 sm:grid-cols-2">
              <div>
                <dt className="text-xs font-semibold tracking-wide text-ink-faint uppercase">Under</dt>
                <dd className="mt-1">{SECURITIES_PATHS[fund.securitiesPath]}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold tracking-wide text-ink-faint uppercase">Who may buy</dt>
                <dd className="mt-1">{INVESTOR_ELIGIBILITY[fund.investorEligibility]}, by the stable's invitation</dd>
              </div>
            </dl>
            <p className="mt-5 max-w-2xl leading-relaxed text-ink-soft">
              A stable that holds parts of horses is close to the line between a racing business and what the law calls an
              investment company, and the rules for each are different. Until SodaPop's lawyers have settled how a stable should be
              set up, its shares are offered only by invitation and are not on the public list.{" "}
              <Link to="/risks" className="font-semibold text-turf hover:underline">
                Read the risks
              </Link>
            </p>
          </Section>
        </div>

        <div className="order-1 pt-10 lg:sticky lg:top-24 lg:order-2">
          <ReserveBox fund={fund} units={units} onUnits={setUnits} />
        </div>
      </div>
    </Page>
  );
}
