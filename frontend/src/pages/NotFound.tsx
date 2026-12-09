import { Page, useTitle } from "../components/Layout.tsx";
import { LinkButton } from "../components/ui.tsx";

/** Shown for unknown addresses, and for horses or stables that are not public. */
export function NotFound({ what = "That page" }: { what?: string }) {
  useTitle("Not found");
  return (
    <Page narrow className="py-20 text-center">
      <p className="figure text-6xl font-semibold text-cherry" aria-hidden>
        404
      </p>
      <h1 className="mt-5 text-4xl leading-tight font-semibold">{what} is not here.</h1>
      <p className="mx-auto mt-4 max-w-md text-lg leading-relaxed text-ink-soft">
        It may have been moved or withdrawn, or the address may be mistyped. Listings that are still being reviewed are
        visible only to the stable that made them.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <LinkButton to="/horses">See the horses</LinkButton>
        <LinkButton to="/" variant="secondary">
          Go to the front page
        </LinkButton>
      </div>
    </Page>
  );
}
