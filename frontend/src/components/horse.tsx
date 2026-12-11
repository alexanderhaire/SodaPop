/**
 * How a horse and its offering are shown in lists and headers.
 */

import { BadgeCheck } from "lucide-react";
import { Link } from "react-router";
import {
  ordinal,
  type HorseDto,
  type MarketSummaryDto,
  type OfferingStatus,
  type OfferingSummaryDto,
  type StableDto,
} from "@sodapop/shared";
import { count, daysUntil, describeHorse, percentOfHorse, recordLine, usd, usd0, usd2 } from "../lib/format.ts";
import { SilksIcon } from "./Silks.tsx";
import { Change, marketTicker } from "./trade/common.tsx";
import { Badge, cx, type Tone } from "./ui.tsx";

const STATUS_BADGES: Record<OfferingStatus, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "neutral" },
  in_review: { label: "With SodaPop for review", tone: "gold" },
  changes_requested: { label: "Changes requested", tone: "cherry" },
  live: { label: "Shares available", tone: "turf" },
  active: { label: "Racing for its owners", tone: "ink" },
  wound_up: { label: "Partnership ended", tone: "neutral" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
};

export function OfferingStatusBadge({ status, className }: { status: OfferingStatus; className?: string }) {
  const badge = STATUS_BADGES[status];
  return (
    <Badge tone={badge.tone} className={className}>
      {status === "live" && <span className="size-1.5 rounded-full bg-turf" aria-hidden />}
      {badge.label}
    </Badge>
  );
}

/** The horse's photograph, or its stable's colours on a programme page when there is none yet. */
export function HorseArt({
  horse,
  stable,
  className,
  eager,
}: {
  horse: Pick<HorseDto, "name" | "photoUrl">;
  stable: Pick<StableDto, "silks" | "name">;
  className?: string;
  eager?: boolean;
}) {
  if (horse.photoUrl) {
    return (
      <img
        src={horse.photoUrl}
        alt={`${horse.name}`}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className={cx("size-full bg-paper-deep object-cover object-[50%_22%]", className)}
      />
    );
  }
  return (
    <div
      className={cx("relative flex size-full items-center justify-center overflow-hidden", className)}
      style={{ backgroundColor: `color-mix(in srgb, ${stable.silks.body} 16%, var(--color-paper-deep))` }}
      role="img"
      aria-label={`${horse.name}: the silks of ${stable.name}`}
    >
      {/* programme-page rules */}
      <div
        className="absolute inset-0 opacity-50"
        style={{
          backgroundImage: "repeating-linear-gradient(to bottom, transparent 0 27px, rgb(29 27 24 / 0.07) 27px 28px)",
        }}
        aria-hidden
      />
      <SilksIcon silks={stable.silks} className="relative h-[78%] w-auto drop-shadow-[0_8px_10px_rgb(29_27_24/0.22)]" />
    </div>
  );
}

export function StableLine({ stable, link = true, className }: { stable: StableDto; link?: boolean; className?: string }) {
  const body = (
    <>
      <SilksIcon silks={stable.silks} className="h-7 w-auto shrink-0" />
      <span className="truncate font-semibold">{stable.name}</span>
      {stable.verificationStatus === "verified" && (
        <BadgeCheck className="size-4 shrink-0 text-turf" aria-label="Stable verified by SodaPop" />
      )}
    </>
  );
  const classes = cx("inline-flex min-w-0 items-center gap-2 text-sm", className);
  return link ? (
    <Link to={`/stables/${stable.slug}`} className={cx(classes, "hover:underline")}>
      {body}
    </Link>
  ) : (
    <span className={classes}>{body}</span>
  );
}

export function ProgressBar({ taken, funded, total, className }: { taken: number; funded: number; total: number; className?: string }) {
  const takenPct = total > 0 ? Math.min((taken / total) * 100, 100) : 0;
  const fundedPct = total > 0 ? Math.min((funded / total) * 100, 100) : 0;
  return (
    <div
      className={cx("relative h-2 overflow-hidden rounded-full bg-paper-deep ring-1 ring-rule ring-inset", className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={taken}
      aria-label="Shares taken"
    >
      <div className="absolute inset-y-0 left-0 bg-turf/35" style={{ width: `${takenPct}%` }} />
      <div className="absolute inset-y-0 left-0 bg-turf" style={{ width: `${fundedPct}%` }} />
    </div>
  );
}

// Saddle-cloth colours by programme number, as used on North American tracks.
const SADDLE_CLOTHS: Record<number, { bg: string; fg: string }> = {
  1: { bg: "#c8102e", fg: "#ffffff" },
  2: { bg: "#ffffff", fg: "#16161a" },
  3: { bg: "#1e46a0", fg: "#ffffff" },
  4: { bg: "#f2c318", fg: "#16161a" },
  5: { bg: "#0b7a4b", fg: "#ffffff" },
  6: { bg: "#16161a", fg: "#f2c318" },
  7: { bg: "#f26b21", fg: "#16161a" },
  8: { bg: "#ef7fa8", fg: "#16161a" },
  9: { bg: "#1fa5a0", fg: "#16161a" },
  10: { bg: "#5b2a86", fg: "#ffffff" },
};

/** A number on a saddle cloth. Used to count steps and name finishing positions. */
export function SaddleCloth({ number, className }: { number: number; className?: string }) {
  const cloth = SADDLE_CLOTHS[number] ?? { bg: "#8b8d8f", fg: "#16161a" };
  return (
    <span
      className={cx(
        "figure inline-flex size-9 shrink-0 items-center justify-center rounded-[5px] border border-ink/70 text-lg font-semibold shadow-[2px_2px_0_rgb(29_27_24/0.85)]",
        className,
      )}
      style={{ backgroundColor: cloth.bg, color: cloth.fg }}
      aria-hidden
    >
      {number}
    </span>
  );
}

export function FinishBadge({ position, fieldSize }: { position: number | null; fieldSize?: number }) {
  if (position === null) return <Badge tone="neutral">Did not finish</Badge>;
  const tone: Tone = position === 1 ? "gold" : position <= 3 ? "turf" : "neutral";
  return (
    <Badge tone={tone}>
      {ordinal(position)}
      {fieldSize ? <span className="font-normal">of {fieldSize}</span> : null}
    </Badge>
  );
}

/** One horse on the marketplace. Where its shares trade, `market` puts their price on the card. */
export function HorseCard({ offering, market }: { offering: OfferingSummaryDto; market?: MarketSummaryDto | undefined }) {
  const { horse, stable, progress } = offering;
  const taken = progress.unitsReserved + progress.unitsFunded;
  const percentPerShare = percentOfHorse(100 / offering.unitsTotal);
  const closesIn = offering.closesOn ? daysUntil(offering.closesOn) : null;

  return (
    <Link
      to={`/horses/${horse.slug}`}
      className="group sheet flex flex-col overflow-hidden transition-shadow hover:shadow-sheet focus-visible:shadow-sheet"
    >
      <div className="relative aspect-[4/3] overflow-hidden border-b border-rule">
        <HorseArt horse={horse} stable={stable} className="transition-transform duration-500 group-hover:scale-[1.03]" />
        <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
          <OfferingStatusBadge status={offering.status} className="shadow-sm" />
          {offering.compliance.audience === "invited" && (
            <Badge tone="ink" className="shadow-sm">
              By invitation
            </Badge>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col p-5">
        <h3 className="text-2xl leading-tight font-semibold group-hover:underline group-hover:decoration-cherry group-hover:underline-offset-4">
          {horse.name}
        </h3>
        <p className="mt-1 text-sm text-ink-soft">
          <span className="first-letter:uppercase">{describeHorse(horse)}</span> · {horse.trainerName}
        </p>

        <div className="mt-4 flex-1">
          {offering.status === "live" ? (
            <>
              <div className="flex items-baseline justify-between gap-3">
                <p>
                  <span className="figure text-2xl font-medium">{usd(offering.unitPriceCents)}</span>
                  <span className="text-sm text-ink-faint"> a share</span>
                </p>
                <p className="text-sm text-ink-faint">{percentPerShare} of the horse</p>
              </div>
              <ProgressBar taken={taken} funded={progress.unitsFunded} total={progress.unitsOffered} className="mt-3" />
              <p className="mt-2 flex justify-between gap-3 text-sm text-ink-faint">
                <span>
                  {count(taken)} of {count(progress.unitsOffered)} shares taken
                </span>
                {closesIn !== null && closesIn >= 0 && <span>{closesIn === 0 ? "closes today" : `${closesIn} days left`}</span>}
              </p>
            </>
          ) : market ? (
            <>
              <p className="flex items-center justify-between gap-3 text-sm">
                <span className="font-semibold text-ink">{marketTicker(horse.slug)}</span>
                <span className="text-ink-faint">{market.state === "paused" ? "Trading paused" : "Trading now"}</span>
              </p>
              <p className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="figure text-2xl font-medium">
                  {market.stats.lastPriceCents === null ? (
                    <>
                      <span className="sr-only">No trades yet</span>
                      <span aria-hidden>–</span>
                    </>
                  ) : (
                    <>
                      <span className="sr-only">Last price </span>
                      {usd2(market.stats.lastPriceCents)}
                    </>
                  )}
                </span>
                <span className="text-sm">
                  <Change stats={market.stats} /> <span className="text-ink-faint">in 24 hours</span>
                </span>
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 border-t border-dashed border-rule pt-3 text-sm">
                <dt className="text-ink-faint">Career record</dt>
                <dd className="figure text-right">{recordLine(horse.record)}</dd>
                <dt className="text-ink-faint">Owners</dt>
                <dd className="figure text-right">{count(progress.ownersCount)}</dd>
              </dl>
            </>
          ) : (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <dt className="text-ink-faint">Career record</dt>
              <dd className="figure text-right">{recordLine(horse.record)}</dd>
              <dt className="text-ink-faint">Career earnings</dt>
              <dd className="figure text-right">{usd0(horse.record.earningsCents)}</dd>
              <dt className="text-ink-faint">Owners</dt>
              <dd className="figure text-right">{count(progress.ownersCount)}</dd>
            </dl>
          )}
        </div>

        <div className="mt-5 flex items-center justify-between gap-3 border-t border-dashed border-rule pt-4">
          <StableLine stable={stable} link={false} />
          <span className="shrink-0 text-xs text-ink-faint">
            {offering.structure === "prepaid" ? "Bills prepaid" : "Bills as they come"}
          </span>
        </div>
      </div>
    </Link>
  );
}
