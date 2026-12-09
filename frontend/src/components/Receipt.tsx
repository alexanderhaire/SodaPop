/**
 * The statement: label on the left, dotted leader, figure on the right.
 * Every breakdown of money on the site is shown this way.
 */

import type { ReactNode } from "react";
import { usd2 } from "../lib/format.ts";
import { cx } from "./ui.tsx";

export function Receipt({
  title,
  subtitle,
  children,
  footer,
  className,
  torn = true,
}: {
  title?: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** A torn bottom edge, like a slip from a till. Turn off inside other panels. */
  torn?: boolean;
}) {
  return (
    <div className={cx("drop-shadow-[0_10px_18px_rgb(29_27_24/0.13)]", className)}>
      <div className={cx("bg-card px-5 pt-5 sm:px-6 sm:pt-6", torn ? "torn-edge rounded-t-md pb-7" : "rounded-md border border-rule pb-5")}>
        {(title || subtitle) && (
          <div className="mb-4 border-b border-dashed border-rule pb-3">
            {title && <p className="font-display text-lg leading-tight font-semibold">{title}</p>}
            {subtitle && <p className="mt-1 text-sm text-ink-faint">{subtitle}</p>}
          </div>
        )}
        <div className="space-y-2.5">{children}</div>
        {footer && <div className="mt-4 text-sm leading-relaxed text-ink-faint">{footer}</div>}
      </div>
    </div>
  );
}

interface LineProps {
  label: ReactNode;
  /** A short note under the label: how the figure was arrived at. */
  detail?: ReactNode;
  /** Signed cents. Negative amounts are shown as deductions. */
  amountCents?: number;
  /** Use instead of `amountCents` for anything that is not money. */
  value?: ReactNode;
  strong?: boolean;
  muted?: boolean;
}

export function ReceiptLine({ label, detail, amountCents, value, strong, muted }: LineProps) {
  const negative = amountCents !== undefined && amountCents < 0;
  return (
    <div className={cx("flex items-baseline gap-2", muted && "text-ink-faint")}>
      <div className="min-w-0 shrink">
        <span className={cx("text-[0.95rem]", strong && "font-semibold")}>{label}</span>
        {detail && <span className="block text-xs leading-snug text-ink-faint">{detail}</span>}
      </div>
      <span className="leader" aria-hidden />
      <span className={cx("figure shrink-0 text-[0.95rem]", strong && "font-medium", negative && "text-cherry-deep")}>
        {value ?? (amountCents !== undefined ? usd2(amountCents) : "")}
      </span>
    </div>
  );
}

/** The bottom line, under a double rule. */
export function ReceiptTotal({
  label,
  amountCents,
  value,
  detail,
  tone,
}: {
  label: ReactNode;
  amountCents?: number;
  value?: ReactNode;
  detail?: ReactNode;
  tone?: "turf" | "cherry";
}) {
  const resolvedTone = tone ?? (amountCents !== undefined && amountCents < 0 ? "cherry" : undefined);
  return (
    <div className="rule-double mt-3 pt-3">
      <div className="flex items-baseline justify-between gap-4">
        <span className="font-semibold">{label}</span>
        <span
          className={cx(
            "figure text-xl font-medium",
            resolvedTone === "turf" && "text-turf",
            resolvedTone === "cherry" && "text-cherry-deep",
          )}
        >
          {value ?? (amountCents !== undefined ? usd2(amountCents) : "")}
        </span>
      </div>
      {detail && <p className="mt-1 text-sm leading-snug text-ink-faint">{detail}</p>}
    </div>
  );
}

export function ReceiptRule() {
  return <div className="border-t border-dashed border-rule" />;
}
