import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BadgeCheck, Clock, MapPin } from "lucide-react";
import { Link, useParams } from "react-router";
import type { OfferingSummaryDto, StableDto } from "@sodapop/shared";
import { HorseCard } from "../components/horse.tsx";
import { Page, useTitle } from "../components/Layout.tsx";
import { SilksIcon } from "../components/Silks.tsx";
import { ErrorNotice, PageLoading } from "../components/ui.tsx";
import { api, ApiError } from "../lib/api.ts";
import { formatMonth, plural } from "../lib/format.ts";
import { NotFound } from "./NotFound.tsx";

interface StablePageData {
  stable: StableDto;
  offerings: OfferingSummaryDto[];
}

const ORDER: Record<string, number> = { live: 0, active: 1, in_review: 2, changes_requested: 3, draft: 4, wound_up: 5, withdrawn: 6 };

export function StablePage() {
  const { slug = "" } = useParams();
  const query = useQuery({
    queryKey: ["stable", slug],
    queryFn: () => api.get<StablePageData>(`/stables/${slug}`),
  });
  useTitle(query.data?.stable.name);

  if (query.isPending) return <PageLoading />;
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound what="That stable" />;
  if (!query.data) {
    return (
      <Page narrow>
        <ErrorNotice error={query.error} />
      </Page>
    );
  }

  const { stable, offerings } = query.data;
  const verified = stable.verificationStatus === "verified";
  const sorted = [...offerings].sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9));
  const open = offerings.filter((offering) => offering.status === "live").length;
  const racing = offerings.filter((offering) => offering.status === "active").length;

  return (
    <Page className="pt-6 sm:pt-8">
      <Link to="/horses" className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-soft hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> All horses
      </Link>

      <header className="mt-5 grid items-center gap-x-10 gap-y-6 md:grid-cols-[15rem_1fr]">
        <div className="sheet flex aspect-square items-center justify-center bg-paper-deep/70 p-8 shadow-sheet">
          <SilksIcon silks={stable.silks} className="h-full w-auto drop-shadow-md" title={`The silks of ${stable.name}`} />
        </div>
        <div>
          <p className="eyebrow text-cherry">Stable</p>
          <h1 className="mt-2 text-4xl leading-[1.05] font-semibold sm:text-5xl">{stable.name}</h1>
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-ink-soft">
            {stable.location && (
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="size-4" aria-hidden /> {stable.location}
              </span>
            )}
            <span>On SodaPop since {formatMonth(stable.createdAt)}</span>
            {offerings.length > 0 && (
              <span>
                {plural(offerings.length, "horse")}
                {open > 0 ? `, ${open} with shares available` : ""}
                {racing > 0 ? `, ${racing} racing` : ""}
              </span>
            )}
          </div>

          <div
            className={
              verified
                ? "mt-5 flex max-w-2xl gap-3 rounded-md border border-turf/30 bg-turf-soft/60 p-4"
                : "mt-5 flex max-w-2xl gap-3 rounded-md border border-gold/40 bg-gold-soft/50 p-4"
            }
          >
            {verified ? (
              <BadgeCheck className="mt-0.5 size-5 shrink-0 text-turf" aria-hidden />
            ) : (
              <Clock className="mt-0.5 size-5 shrink-0 text-gold" aria-hidden />
            )}
            <p className="text-sm leading-relaxed">
              {verified ? (
                <>
                  <strong>Verified by SodaPop.</strong> We have checked who runs this stable and its racing licence. That is
                  a check of identity. It says nothing about how its horses will run.
                </>
              ) : (
                <>
                  <strong>Not verified yet.</strong> SodaPop has not finished checking who runs this stable. Its listings
                  cannot open to members until that is done.
                </>
              )}
            </p>
          </div>
        </div>
      </header>

      {(stable.about || stable.licenseInfo) && (
        <section className="mt-12 grid gap-x-12 gap-y-8 border-t border-rule pt-10 md:grid-cols-[1fr_20rem]">
          {stable.about && (
            <div>
              <h2 className="text-2xl font-semibold">About the stable</h2>
              <p className="prose-plain mt-3 max-w-2xl text-lg">{stable.about}</p>
            </div>
          )}
          {stable.licenseInfo && (
            <div>
              <h2 className="text-lg font-semibold">Licences</h2>
              <p className="prose-plain mt-2 text-[0.95rem] text-ink-soft">{stable.licenseInfo}</p>
              <p className="mt-3 text-xs leading-relaxed text-ink-faint">As stated by the stable.</p>
            </div>
          )}
        </section>
      )}

      <section className="mt-12 border-t border-rule pt-10">
        <h2 className="text-3xl font-semibold">Horses</h2>
        {sorted.length === 0 ? (
          <p className="mt-4 text-lg text-ink-soft">This stable has not listed a horse yet.</p>
        ) : (
          <div className="mt-7 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {sorted.map((offering) => (
              <HorseCard key={offering.id} offering={offering} />
            ))}
          </div>
        )}
      </section>
    </Page>
  );
}
