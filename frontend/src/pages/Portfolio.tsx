import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import {
  formatFraction,
  SUBSCRIPTION_STATUSES,
  type KycStatus,
  type PortfolioDto,
  type PortfolioHoldingDto,
  type PortfolioStableShareDto,
  type SubscriptionDto,
} from "@sodapop/shared";
import { HorseArt, HorseCard, OfferingStatusBadge, StableLine } from "../components/horse.tsx";
import { orderLine, orderProgress } from "../components/market.tsx";
import { Page, PageHeader, useTitle } from "../components/Layout.tsx";
import { blankToNull } from "../components/member/forms.ts";
import { AccreditationBadge, KycBadge, kycMeaning } from "../components/member/status.tsx";
import { ReceiptLine } from "../components/Receipt.tsx";
import { SilksIcon } from "../components/Silks.tsx";
import { StableFundStatusBadge } from "../components/stableShares.tsx";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorNotice,
  LinkButton,
  Notice,
  PageLoading,
  Stat,
  TableScroll,
  TD,
  TD_NUM,
  TextAreaField,
  TH,
  TH_NUM,
} from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { count, formatDate, percentOfHorse, plural, usd, usd2 } from "../lib/format.ts";
import { useSave, useSession } from "../lib/session.tsx";

function SectionTitle({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return (
    <div className="mb-5">
      <h2 id={id} className="text-2xl leading-tight font-semibold sm:text-3xl">
        {title}
      </h2>
      {children && <p className="mt-1.5 max-w-2xl leading-relaxed text-ink-soft">{children}</p>}
    </div>
  );
}

// --- horses the member owns part of -----------------------------------------------------

function HoldingCard({ holding }: { holding: PortfolioHoldingDto }) {
  const { offering } = holding;
  const { horse, stable } = offering;
  const stillOpen = offering.status === "live";
  const ended = offering.status === "wound_up";
  const due = holding.callsDueCents;

  return (
    <article className="sheet overflow-hidden" aria-labelledby={`holding-${offering.id}`}>
      <div className="flex flex-col sm:flex-row">
        <div className="aspect-[5/2] shrink-0 overflow-hidden border-b border-rule sm:aspect-auto sm:w-44 sm:border-r sm:border-b-0">
          <HorseArt horse={horse} stable={stable} />
        </div>
        <div className="min-w-0 flex-1 p-5">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <h3 id={`holding-${offering.id}`} className="text-2xl leading-tight font-semibold">
                <Link to={`/horses/${horse.slug}`} className="decoration-cherry underline-offset-4 hover:underline">
                  {horse.name}
                </Link>
              </h3>
              <p className="mt-1 text-ink-soft">
                {plural(holding.units, "share")} · {percentOfHorse(holding.percent)} of the horse
              </p>
            </div>
            <OfferingStatusBadge status={offering.status} />
          </div>
          <StableLine stable={stable} className="mt-2" />

          <div className="mt-4 space-y-2 border-t border-dashed border-rule pt-4">
            {holding.paidInCents > 0 ? (
              <ReceiptLine label={`Paid for ${plural(holding.units, "share")}`} value={usd2(holding.paidInCents)} />
            ) : (
              <ReceiptLine label="Paid for these shares" detail="Kept by your stable when the offering closed" value="–" />
            )}
            {holding.contributedCents > 0 && <ReceiptLine label="Paid on capital calls" value={usd2(holding.contributedCents)} />}
            {!stillOpen && <ReceiptLine label="Payouts received" value={usd2(holding.distributionsPaidCents)} />}
            {holding.distributionsPendingCents > 0 && (
              <ReceiptLine
                label="Payout declared, not yet sent"
                detail="The stable has set this aside for you"
                value={usd2(holding.distributionsPendingCents)}
              />
            )}
            {due > 0 && (
              <ReceiptLine
                label="Capital call due from you"
                detail="Your part of a top-up the stable has asked every owner for"
                value={<span className="font-medium text-cherry-deep">{usd2(due)}</span>}
                strong
              />
            )}
            {offering.status === "active" && (
              <ReceiptLine
                label="Your part of the horse's account"
                detail="Held to pay its bills. It is paid out only when the stable declares a payout."
                value={usd2(holding.shareOfBalanceCents)}
              />
            )}
            {offering.status === "active" && holding.bookValuePerShareCents !== null && (
              <ReceiptLine
                label="Book value of your shares"
                detail={`${usd2(holding.bookValuePerShareCents)} a share: the horse at its last price tag plus the account, an estimate and not a price`}
                value={usd2(holding.bookValuePerShareCents * holding.units)}
              />
            )}
            {offering.status === "active" && holding.lastTradePriceCents !== null && (
              <ReceiptLine
                label="At the last practice trade"
                detail={`${usd2(holding.lastTradePriceCents)} a share, between sample accounts`}
                value={usd2(holding.lastTradePriceCents * holding.units)}
              />
            )}
          </div>

          {stillOpen && (
            <p className="mt-4 text-sm leading-relaxed text-ink-soft">
              Your payment has been recorded and these shares are yours. The offering is still open; the horse's account
              opens, and its books start, on the day it closes.
            </p>
          )}
          {ended && (
            <p className="mt-4 text-sm leading-relaxed text-ink-soft">
              This partnership has ended and its account is closed. The statement shows every entry, through to the final
              payout.
            </p>
          )}

          <div className="mt-5 flex flex-wrap gap-3">
            <LinkButton to={`/portfolio/${offering.id}`} size="sm">
              See my statement
            </LinkButton>
            <LinkButton to={`/horses/${horse.slug}`} variant="secondary" size="sm">
              Horse page
            </LinkButton>
          </div>
        </div>
      </div>
    </article>
  );
}

// --- shares in stables ------------------------------------------------------------------

type StableReservation = PortfolioStableShareDto["reservations"][number];

function StableShareCard({
  share,
  onCancel,
}: {
  share: PortfolioStableShareDto;
  onCancel: (reservation: StableReservation) => void;
}) {
  const { stable } = share;
  const running = share.status === "active";
  const waiting = share.reservations.filter((reservation) => reservation.status === "reserved");
  const paid = share.reservations.filter((reservation) => reservation.status === "funded");
  const invitedOnly = share.status === "live" && share.reservations.length === 0;
  return (
    <article className="sheet p-5" aria-labelledby={`stable-share-${share.fundId}`}>
      <div className="flex flex-wrap items-start gap-4">
        <SilksIcon silks={stable.silks} className="h-16 w-auto shrink-0" title={`The silks of ${stable.name}`} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <h3 id={`stable-share-${share.fundId}`} className="text-2xl leading-tight font-semibold">
                <Link to={`/stables/${stable.slug}/shares`} className="decoration-cherry underline-offset-4 hover:underline">
                  {stable.name}
                </Link>
              </h3>
              <p className="mt-1 text-ink-soft">
                {running
                  ? `${plural(share.unitsHeld, "share")} · ${formatFraction(share.unitsHeld / share.unitsTotal)} of the stable`
                  : invitedOnly
                    ? "The stable invited you to buy shares in it"
                    : `Shares at ${usd(share.unitPriceCents)} each`}
              </p>
            </div>
            <StableFundStatusBadge status={share.status} />
          </div>

          {!running && (waiting.length > 0 || paid.length > 0) && (
            <div className="mt-4 space-y-3 border-t border-dashed border-rule pt-4">
              {[...paid, ...waiting].map((reservation) => (
                <div key={reservation.id} className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <ReceiptLine
                      label={plural(reservation.units, "share")}
                      detail={
                        reservation.status === "funded"
                          ? "Paid for. The shares are issued when the offering closes."
                          : `Reserved ${formatDate(reservation.createdAt)}. Waiting for your payment.`
                      }
                      amountCents={reservation.totalCents}
                    />
                  </div>
                  {reservation.status === "reserved" ? (
                    <Button variant="danger" size="sm" onClick={() => onCancel(reservation)}>
                      Cancel
                    </Button>
                  ) : (
                    <Badge tone="turf">Paid</Badge>
                  )}
                </div>
              ))}
            </div>
          )}

          {invitedOnly && (
            <p className="mt-3 text-sm leading-relaxed text-ink-soft">
              These shares are offered by invitation and are not on the public list. This is where to find them again.
            </p>
          )}

          <div className="mt-5 flex flex-wrap gap-3">
            {running && (
              <LinkButton to={`/portfolio/stables/${share.fundId}`} size="sm">
                See my statement
              </LinkButton>
            )}
            <LinkButton to={`/stables/${stable.slug}/shares`} variant={running ? "secondary" : "primary"} size="sm">
              {invitedOnly ? "See the offering" : "The stable's terms"}
            </LinkButton>
          </div>
        </div>
      </div>
    </article>
  );
}

function CancelStableReservationDialog({
  reservation,
  stableName,
  onClose,
}: {
  reservation: StableReservation | null;
  stableName: string;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const cancel = useSave((input: { id: string; reason: string | null }) =>
    api.post(`/stable-reservations/${input.id}/cancel`, { reason: input.reason }),
  );
  const close = () => {
    onClose();
    setReason("");
    cancel.reset();
  };
  return (
    <Dialog open={reservation !== null} onClose={close} title="Cancel this reservation?">
      {reservation && (
        <>
          <p className="leading-relaxed">
            Your {plural(reservation.units, "share")} in <strong>{stableName}</strong> (
            <span className="figure">{usd2(reservation.totalCents)}</span>) will go back on offer. You have not been charged, so
            there is nothing to refund.
          </p>
          <TextAreaField
            className="mt-5"
            label="Why are you cancelling?"
            optional
            rows={3}
            maxLength={300}
            value={reason}
            onChange={setReason}
            hint="Kept with the record of this reservation."
          />
          <ErrorNotice error={cancel.error} className="mt-4" />
          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <Button variant="secondary" onClick={close}>
              Keep my reservation
            </Button>
            <Button
              variant="danger"
              busy={cancel.isPending}
              onClick={() => cancel.mutate({ id: reservation.id, reason: blankToNull(reason) }, { onSuccess: close })}
            >
              Cancel reservation
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

// --- reservations ------------------------------------------------------------------------

function ReservationCard({
  reservation,
  kycStatus,
  onCancel,
}: {
  reservation: SubscriptionDto;
  kycStatus: KycStatus;
  onCancel: () => void;
}) {
  const { platform } = useSession();
  const verified = kycStatus === "verified";
  // Whether the stable has to wait for the identity check before recording a payment.
  const waitsForCheck = !verified && platform.requireKycToFund;
  return (
    <article className="sheet p-5" aria-labelledby={`reservation-${reservation.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div>
          <h3 id={`reservation-${reservation.id}`} className="text-xl leading-tight font-semibold">
            <Link to={`/horses/${reservation.horseSlug}`} className="decoration-cherry underline-offset-4 hover:underline">
              {reservation.horseName}
            </Link>
          </h3>
          <p className="mt-1 text-sm text-ink-faint">Reserved {formatDate(reservation.createdAt)}</p>
        </div>
        <Badge tone="gold">Awaiting your payment</Badge>
      </div>

      <div className="mt-4 rounded-md bg-paper px-4 py-3">
        <ReceiptLine
          label={plural(reservation.units, "share")}
          detail={`at ${usd(reservation.unitPriceCents)} a share`}
          amountCents={reservation.totalCents}
          strong
        />
      </div>

      <div className="mt-4">
        <p className="text-sm font-semibold">What happens next</p>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-ink-soft marker:font-semibold marker:text-ink">
          {waitsForCheck && <li>SodaPop confirms who you are. Until it has, the stable cannot record a payment from you.</li>}
          <li>The stable sends you its payment instructions. Nothing is charged through this site.</li>
          <li>You pay the stable.</li>
          <li>The stable records your payment here. From then on the shares are yours.</li>
        </ol>
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="text-ink-faint">Your identity check</span>
          <KycBadge status={kycStatus} />
          {!verified && (
            <Link to="/account#identity" className="font-semibold text-turf hover:underline">
              See where it stands
            </Link>
          )}
        </p>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-rule pt-4">
        <p className="text-sm text-ink-faint">You can cancel any time before your payment is recorded.</p>
        <Button variant="danger" size="sm" onClick={onCancel}>
          Cancel reservation
        </Button>
      </div>
    </article>
  );
}

function CancelDialog({
  reservation,
  onClose,
  onCancelled,
}: {
  reservation: SubscriptionDto | null;
  onClose: () => void;
  onCancelled: (reservation: SubscriptionDto) => void;
}) {
  const [reason, setReason] = useState("");
  const cancel = useSave((input: { id: string; reason: string | null }) =>
    api.post(`/reservations/${input.id}/cancel`, { reason: input.reason }),
  );

  const close = () => {
    onClose();
    setReason("");
    cancel.reset();
  };

  return (
    <Dialog open={reservation !== null} onClose={close} title="Cancel this reservation?">
      {reservation && (
        <>
          <p className="leading-relaxed">
            Your {plural(reservation.units, "share")} in <strong>{reservation.horseName}</strong> (
            <span className="figure">{usd2(reservation.totalCents)}</span>) will go back on offer. You have not been charged,
            so there is nothing to refund.
          </p>
          <TextAreaField
            className="mt-5"
            label="Why are you cancelling?"
            optional
            rows={3}
            maxLength={300}
            value={reason}
            onChange={setReason}
            hint="Kept with the record of this reservation."
          />
          <ErrorNotice error={cancel.error} className="mt-4" />
          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <Button variant="secondary" onClick={close}>
              Keep my reservation
            </Button>
            <Button
              variant="danger"
              busy={cancel.isPending}
              onClick={() =>
                cancel.mutate(
                  { id: reservation.id, reason: blankToNull(reason) },
                  {
                    onSuccess: () => {
                      onCancelled(reservation);
                      close();
                    },
                  },
                )
              }
            >
              Cancel reservation
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

function PastReservations({ reservations }: { reservations: SubscriptionDto[] }) {
  return (
    <TableScroll label="Past reservations">
      <table className="w-full min-w-[520px] border-collapse">
        <thead>
          <tr>
            <th className={TH}>Horse</th>
            <th className={TH}>Reserved</th>
            <th className={TH_NUM}>Shares</th>
            <th className={TH_NUM}>Amount</th>
            <th className={TH}>What happened</th>
          </tr>
        </thead>
        <tbody>
          {reservations.map((reservation) => (
            <tr key={reservation.id}>
              <td className={TD}>
                <Link to={`/horses/${reservation.horseSlug}`} className="font-semibold hover:underline">
                  {reservation.horseName}
                </Link>
              </td>
              <td className={TD}>{formatDate(reservation.createdAt)}</td>
              <td className={TD_NUM}>{count(reservation.units)}</td>
              <td className={TD_NUM}>{usd2(reservation.totalCents)}</td>
              <td className={TD}>
                {SUBSCRIPTION_STATUSES[reservation.status]}
                {reservation.cancelledAt ? `, ${formatDate(reservation.cancelledAt)}` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

// --- the member's standing ---------------------------------------------------------------------

function WaitingOrders({ orders }: { orders: PortfolioDto["orders"] }) {
  const cancel = useSave((orderId: string) => api.post(`/orders/${orderId}/cancel`, {}));
  return (
    <>
      <ErrorNotice error={cancel.error} className="mb-3" />
      <ul className="divide-y divide-rule-soft border-y border-rule-soft">
        {orders.map((order) => (
          <li key={order.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
            <div className="min-w-0">
              <p className="font-semibold">
                <Link to={`/horses/${order.horseSlug}#market`} className="hover:underline">
                  {order.horseName}
                </Link>
              </p>
              <p className="text-sm text-ink-soft">
                {orderLine(order)} · {orderProgress(order)}
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              busy={cancel.isPending && cancel.variables === order.id}
              onClick={() => cancel.mutate(order.id)}
              aria-label={`Cancel: ${orderLine(order)}, ${order.horseName}`}
            >
              Cancel
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}

function Standing({ waitingToPay }: { waitingToPay: boolean }) {
  const { user, platform } = useSession();
  if (!user) return null;
  const verified = user.kycStatus === "verified";
  return (
    <aside className="sheet p-5" aria-labelledby="standing">
      <h2 id="standing" className="text-lg font-semibold">
        Your standing with SodaPop
      </h2>
      <dl className="mt-4 space-y-4 text-sm">
        <div>
          <dt className="flex items-center justify-between gap-3">
            <span className="font-semibold">Identity check</span>
            <KycBadge status={user.kycStatus} />
          </dt>
          <dd className="mt-1.5 leading-relaxed text-ink-soft">{kycMeaning(user.kycStatus)}</dd>
        </div>
        <div>
          <dt className="flex items-center justify-between gap-3">
            <span className="font-semibold">Accredited status</span>
            <AccreditationBadge status={user.accreditationStatus} />
          </dt>
          <dd className="mt-1.5 leading-relaxed text-ink-soft">
            {user.accreditationStatus === "not_provided" && "Only needed for offerings that are limited to accredited members."}
            {user.accreditationStatus === "self_certified" &&
              "Your own statement. Offerings made under Rule 506(c) also need SodaPop to check your documents."}
            {user.accreditationStatus === "verified" && "SodaPop has checked your documents."}
          </dd>
        </div>
      </dl>
      {!verified && waitingToPay && platform.requireKycToFund && (
        <Notice tone="warning" className="mt-4">
          Your reservation is safe, but the stable cannot record your payment until your identity check reads Verified.
        </Notice>
      )}
      <p className="mt-4 border-t border-dashed border-rule pt-4 text-sm">
        <Link to="/account" className="font-semibold text-turf hover:underline">
          Go to my account
        </Link>
      </p>
    </aside>
  );
}

// --- the page ----------------------------------------------------------------------------

export function Portfolio() {
  useTitle("My shares");
  const { user } = useSession();
  const portfolio = useQuery({ queryKey: ["portfolio"], queryFn: () => api.get<PortfolioDto>("/portfolio") });
  const [cancelling, setCancelling] = useState<SubscriptionDto | null>(null);
  const [cancelled, setCancelled] = useState<SubscriptionDto | null>(null);
  const [cancellingStable, setCancellingStable] = useState<{ reservation: StableReservation; stableName: string } | null>(null);

  if (portfolio.isPending) return <PageLoading />;
  if (!portfolio.data) {
    return (
      <Page narrow>
        <ErrorNotice error={portfolio.error} />
      </Page>
    );
  }

  const { holdings, reservations, totals } = portfolio.data;
  const orders = portfolio.data.orders ?? [];
  const valued = holdings.filter((holding) => holding.bookValuePerShareCents !== null);
  const bookValue = valued.reduce((sum, holding) => sum + (holding.bookValuePerShareCents ?? 0) * holding.units, 0);
  // Listings by invitation the member was let into and has not reserved in. They are on no other page.
  const invitations = portfolio.data.invitations ?? [];
  const waiting = reservations.filter((reservation) => reservation.status === "reserved");
  const past = reservations.filter((reservation) => reservation.status === "cancelled" || reservation.status === "refunded");
  const inAccounts = holdings.reduce((sum, holding) => sum + holding.shareOfBalanceCents, 0);
  const stableShares = portfolio.data.stableShares ?? [];
  const empty = holdings.length === 0 && waiting.length === 0 && invitations.length === 0 && stableShares.length === 0;
  const firstName = user?.fullName.split(" ")[0];

  return (
    <Page>
      <PageHeader eyebrow="My shares" title={firstName ? `${firstName}'s horses` : "My horses"}>
        <p>
          What you own, what you have paid and what has come back. Each horse has a statement with every entry in its
          account.
        </p>
      </PageHeader>

      {cancelled && (
        <Notice tone="success" className="mb-8">
          Your reservation for {plural(cancelled.units, "share")} in {cancelled.horseName} was cancelled. Nothing was charged.
        </Notice>
      )}

      {empty ? (
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <EmptyState title="You do not own any shares yet" action={<LinkButton to="/horses">See the horses</LinkButton>}>
            <p>
              When you reserve shares in a horse they show here, with what happens next. Once the stable records your payment
              you also get the horse's books and a statement of your own.
            </p>
            <p className="mt-3">
              New to this?{" "}
              <Link to="/economics" className="font-semibold text-turf hover:underline">
                See how the money works in racing
              </Link>{" "}
              and{" "}
              <Link to="/risks" className="font-semibold text-turf hover:underline">
                read the risks
              </Link>{" "}
              first.
            </p>
          </EmptyState>
          <Standing waitingToPay={false} />
        </div>
      ) : (
        <>
          {holdings.length > 0 && (
            <div className="sheet mb-10 grid grid-cols-2 gap-x-8 gap-y-6 p-5 sm:p-6 lg:grid-cols-4">
              <Stat label="Paid for shares" value={usd2(totals.paidInCents)} />
              {totals.contributedCents > 0 && <Stat label="Paid on capital calls" value={usd2(totals.contributedCents)} />}
              <Stat label="Payouts received" value={usd2(totals.distributionsPaidCents)} tone="turf" />
              {totals.callsDueCents > 0 ? (
                <Stat label="Capital calls due" value={usd2(totals.callsDueCents)} tone="cherry" hint="See the statement for each horse" />
              ) : (
                <Stat label="Capital calls due" value={usd2(0)} hint="Nothing is owed" />
              )}
              <Stat label="Your part of the accounts" value={usd2(inAccounts)} hint="Held by the horses to pay their bills" />
              {valued.length > 0 && (
                <Stat label="Book value of your shares" value={usd2(bookValue)} hint="Horses racing now, an estimate from their books" />
              )}
            </div>
          )}

          <div className="grid items-start gap-x-10 gap-y-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 space-y-12">
              {waiting.length > 0 && (
                <section aria-labelledby="waiting">
                  <SectionTitle id="waiting" title="Reservations awaiting payment">
                    These shares are held for you. They become yours when the stable records your payment.
                  </SectionTitle>
                  <div className="space-y-5">
                    {waiting.map((reservation) => (
                      <ReservationCard
                        key={reservation.id}
                        reservation={reservation}
                        kycStatus={user?.kycStatus ?? "not_started"}
                        onCancel={() => setCancelling(reservation)}
                      />
                    ))}
                  </div>
                </section>
              )}

              {invitations.length > 0 && (
                <section aria-labelledby="invited">
                  <SectionTitle id="invited" title="Horses you have been invited to">
                    These are offered by invitation and are not on the public list. A stable sent you a link to each one,
                    and this is where to find them again.
                  </SectionTitle>
                  <div className="grid gap-5 sm:grid-cols-2">
                    {invitations.map((offering) => (
                      <HorseCard key={offering.id} offering={offering} />
                    ))}
                  </div>
                </section>
              )}

              <section aria-labelledby="owned">
                <SectionTitle id="owned" title="Horses you own shares in" />
                {holdings.length === 0 ? (
                  <p className="leading-relaxed text-ink-soft">
                    None yet. A horse appears here once the stable has recorded your payment for its shares.
                  </p>
                ) : (
                  <div className="space-y-5">
                    {holdings.map((holding) => (
                      <HoldingCard key={holding.offering.id} holding={holding} />
                    ))}
                  </div>
                )}
              </section>

              {orders.length > 0 && (
                <section aria-labelledby="orders">
                  <SectionTitle id="orders" title="Practice orders waiting">
                    They wait in each horse&rsquo;s book until another member matches them or you cancel them. Sample accounts only: no
                    money changes hands.
                  </SectionTitle>
                  <WaitingOrders orders={orders} />
                </section>
              )}

              {stableShares.length > 0 && (
                <section aria-labelledby="stables">
                  <SectionTitle id="stables" title="Shares in stables">
                    A share of a stable is a share of its part of each of its horses and of its account. These are offered by
                    invitation only.
                  </SectionTitle>
                  <div className="space-y-5">
                    {stableShares.map((share) => (
                      <StableShareCard
                        key={share.fundId}
                        share={share}
                        onCancel={(reservation) => setCancellingStable({ reservation, stableName: share.stable.name })}
                      />
                    ))}
                  </div>
                </section>
              )}

              {past.length > 0 && (
                <section aria-labelledby="past">
                  <SectionTitle id="past" title="Past reservations" />
                  <PastReservations reservations={past} />
                </section>
              )}
            </div>

            <div className="space-y-5 lg:sticky lg:top-24">
              <Standing waitingToPay={waiting.length > 0} />
              <p className="px-1 text-sm leading-relaxed text-ink-faint">
                Looking for another horse?{" "}
                <Link to="/horses" className="font-semibold text-turf hover:underline">
                  See what is on offer
                </Link>
                .
              </p>
            </div>
          </div>
        </>
      )}

      <CancelStableReservationDialog
        reservation={cancellingStable?.reservation ?? null}
        stableName={cancellingStable?.stableName ?? ""}
        onClose={() => setCancellingStable(null)}
      />
      <CancelDialog
        reservation={cancelling}
        onClose={() => setCancelling(null)}
        onCancelled={(reservation) => setCancelled(reservation)}
      />
    </Page>
  );
}
