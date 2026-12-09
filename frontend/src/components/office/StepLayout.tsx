/** Layout pieces shared by the steps of the listing form. */

import type { ReactNode } from "react";
import { cx } from "../ui.tsx";
import type { ListingDraft, ListingMath } from "./listingDraft.ts";

export interface StepProps {
  draft: ListingDraft;
  /** Change the working copy. Always given the latest copy, so quick edits never overwrite each other. */
  setDraft: (change: (draft: ListingDraft) => ListingDraft) => void;
  /** Problems to show next to fields, by field path. */
  errors: Record<string, string>;
  math: ListingMath;
}

/** The form on the left and what members will see, worked out live, on the right. */
export function StepColumns({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="grid items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_23rem]">
      <div className="min-w-0 space-y-10">{children}</div>
      {aside && (
        // Stays in view beside the form. When it is taller than the window it scrolls on its own, so its
        // last slip can still be reached; the padding leaves room for the slips' shadows inside the scroll box.
        <aside className="min-w-0 space-y-6 lg:sticky lg:top-21 lg:-m-3 lg:max-h-[calc(100dvh-5.25rem)] lg:overflow-y-auto lg:p-3 lg:[scrollbar-width:thin]">
          {aside}
        </aside>
      )}
    </div>
  );
}

export function FormSection({
  title,
  intro,
  children,
  className,
}: {
  title: string;
  intro?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("border-t border-rule pt-7 first:border-t-0 first:pt-0", className)}>
      <h2 className="text-2xl leading-tight font-semibold">{title}</h2>
      {intro && <div className="mt-2 max-w-prose leading-relaxed text-ink-soft">{intro}</div>}
      <div className="mt-5 space-y-5">{children}</div>
    </section>
  );
}

/** Two fields side by side on anything wider than a phone. */
export function Pair({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("grid gap-5 sm:grid-cols-2", className)}>{children}</div>;
}

/** A label and a figure on one line, for totals beside a form. */
export function Tally({ label, value, detail }: { label: string; value: ReactNode; detail?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-rule-soft py-2.5 text-[0.95rem]">
      <dt className="text-ink-faint">{label}</dt>
      <dd className="text-right">
        <span className="figure font-medium">{value}</span>
        {detail && <span className="block text-sm text-ink-faint">{detail}</span>}
      </dd>
    </div>
  );
}
