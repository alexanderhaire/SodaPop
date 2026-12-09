import type { ReactNode } from "react";
import { cx } from "../ui.tsx";

/**
 * Every value a status can take, each with what it means, and a mark on the
 * one that applies now. Used to explain the identity check and the accredited
 * status instead of leaving a bare badge.
 */
export function StatusList<Key extends string>({
  label,
  current,
  currentLabel = "Yours now",
  items,
}: {
  label: string;
  current: Key;
  currentLabel?: string;
  items: readonly { key: Key; badge: ReactNode; text: ReactNode }[];
}) {
  return (
    <ul aria-label={label} className="overflow-hidden rounded-md border border-rule">
      {items.map((item) => {
        const active = item.key === current;
        return (
          <li
            key={item.key}
            aria-current={active ? "true" : undefined}
            className={cx(
              "flex flex-wrap items-baseline gap-x-4 gap-y-1.5 border-b border-rule-soft px-4 py-3 last:border-b-0",
              active ? "bg-paper shadow-[inset_3px_0_0_var(--color-turf)]" : "text-ink-soft",
            )}
          >
            <span className="flex w-40 shrink-0 items-center gap-2">{item.badge}</span>
            <span className="min-w-0 flex-1 basis-60 text-sm leading-relaxed">
              {item.text}
              {active && <span className="ml-2 font-semibold whitespace-nowrap text-turf-deep">{currentLabel}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
