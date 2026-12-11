/**
 * The small set of building blocks every page is made from.
 */

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { Link } from "react-router";
import { parseDollarsToCents, parsePercentToBps, parseTypedNumber } from "@sodapop/shared";
import { errorMessage } from "../lib/api.ts";
import { keystroke } from "../lib/typing.ts";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

// --- buttons -------------------------------------------------------------------

type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "danger";
type ButtonSize = "sm" | "md" | "lg";

const BUTTON_BASE =
  "inline-flex items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap transition-colors " +
  "disabled:cursor-not-allowed disabled:opacity-55 cursor-pointer select-none";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-turf text-card hover:bg-turf-deep active:bg-turf-deep",
  accent: "bg-cherry text-card hover:bg-cherry-deep active:bg-cherry-deep",
  secondary: "bg-card text-ink border border-ink/25 hover:border-ink/60 hover:bg-paper",
  ghost: "text-turf hover:bg-turf-soft",
  danger: "bg-card text-cherry-deep border border-cherry/40 hover:bg-cherry-soft",
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: "text-sm px-3 py-1.5",
  md: "text-[0.95rem] px-4 py-2.5",
  lg: "text-base px-6 py-3.5",
};

export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md", extra?: string): string {
  return cx(BUTTON_BASE, BUTTON_VARIANTS[variant], BUTTON_SIZES[size], extra);
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner and blocks further clicks. */
  busy?: boolean;
}

export function Button({ variant, size, busy, className, children, disabled, type, ...rest }: ButtonProps) {
  return (
    <button
      type={type ?? "button"}
      className={buttonClass(variant, size, className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

interface LinkButtonProps {
  to: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  children: ReactNode;
}

/** A link that looks like a button. Paths starting with "/" stay inside the app. */
export function LinkButton({ to, variant, size, className, children }: LinkButtonProps) {
  const classes = buttonClass(variant, size, className);
  if (to.startsWith("/") && !to.startsWith("/api/") && !to.startsWith("/uploads/")) {
    return (
      <Link to={to} className={classes}>
        {children}
      </Link>
    );
  }
  return (
    <a href={to} className={classes}>
      {children}
    </a>
  );
}

// --- small display pieces ----------------------------------------------------------

export type Tone = "neutral" | "turf" | "cherry" | "gold" | "ink";

const BADGE_TONES: Record<Tone, string> = {
  neutral: "bg-paper-deep text-ink-soft border-rule",
  turf: "bg-turf-soft text-turf-deep border-turf/25",
  cherry: "bg-cherry-soft text-cherry-deep border-cherry/25",
  gold: "bg-gold-soft text-ink border-gold/40",
  ink: "bg-ink text-card border-ink",
};

export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap",
        BADGE_TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-ink-faint">
      <LoaderCircle className="size-5 animate-spin" aria-hidden />
      <span>{label}…</span>
    </span>
  );
}

export function PageLoading() {
  return (
    <div className="mx-auto flex min-h-[40vh] max-w-6xl items-center justify-center px-5">
      <Spinner />
    </div>
  );
}

type NoticeTone = "info" | "success" | "warning" | "danger";

const NOTICE_TONES: Record<NoticeTone, { box: string; icon: ReactNode }> = {
  info: { box: "border-rule bg-paper-deep/60 text-ink-soft", icon: <Info className="size-5 text-ink-faint" aria-hidden /> },
  success: { box: "border-turf/30 bg-turf-soft text-turf-deep", icon: <CircleCheck className="size-5" aria-hidden /> },
  warning: { box: "border-gold/45 bg-gold-soft/70 text-ink", icon: <TriangleAlert className="size-5 text-gold" aria-hidden /> },
  danger: { box: "border-cherry/35 bg-cherry-soft text-cherry-deep", icon: <CircleAlert className="size-5" aria-hidden /> },
};

export function Notice({
  tone = "info",
  title,
  children,
  className,
}: {
  tone?: NoticeTone;
  title?: string;
  children?: ReactNode;
  className?: string;
}) {
  const style = NOTICE_TONES[tone];
  return (
    <div
      role={tone === "danger" ? "alert" : undefined}
      className={cx("flex gap-3 rounded-md border px-4 py-3 text-sm leading-relaxed", style.box, className)}
    >
      <span className="mt-0.5 shrink-0">{style.icon}</span>
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        {children}
      </div>
    </div>
  );
}

/** Shows what went wrong with a query or a save, if anything did. */
export function ErrorNotice({ error, className }: { error: unknown; className?: string }) {
  if (!error) return null;
  return (
    <Notice tone="danger" className={className}>
      {errorMessage(error)}
    </Notice>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-rule px-6 py-10 text-center">
      <p className="font-display text-xl font-semibold">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-prose text-sm leading-relaxed text-ink-soft">{children}</div>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "cherry" | "turf" }) {
  return (
    <div>
      <p className="text-xs font-semibold tracking-wide text-ink-faint uppercase">{label}</p>
      <p
        className={cx(
          "figure mt-1 text-2xl font-medium",
          tone === "cherry" && "text-cherry-deep",
          tone === "turf" && "text-turf",
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-0.5 text-sm text-ink-faint">{hint}</p>}
    </div>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  children,
  id,
}: {
  eyebrow?: string;
  title: string;
  children?: ReactNode;
  id?: string;
}) {
  return (
    <div id={id} className="max-w-3xl scroll-mt-24">
      {eyebrow && <p className="eyebrow text-cherry">{eyebrow}</p>}
      <h2 className="mt-2 text-3xl leading-tight font-semibold sm:text-4xl">{title}</h2>
      {children && <div className="mt-3 text-lg leading-relaxed text-ink-soft">{children}</div>}
    </div>
  );
}

// --- form fields -------------------------------------------------------------------

const INPUT_CLASS =
  "block w-full rounded-md border border-ink/25 bg-card px-3 py-2 text-[0.95rem] text-ink placeholder:text-ink-faint/70 " +
  "focus:border-turf focus:outline-2 focus:outline-offset-0 focus:outline-turf/35 disabled:bg-paper-deep disabled:text-ink-faint";

interface FieldProps {
  label: string;
  hint?: ReactNode;
  error?: string;
  /** Marks the field as optional next to the label. */
  optional?: boolean;
  className?: string;
  children: (props: { id: string; "aria-invalid"?: true; "aria-describedby"?: string }) => ReactNode;
}

/** A label, a control, a hint, and the error for that control, wired together for screen readers. */
export function Field({ label, hint, error, optional, className, children }: FieldProps) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 flex items-baseline justify-between gap-3 text-sm font-semibold">
        <span>{label}</span>
        {optional && <span className="text-xs font-normal text-ink-faint">optional</span>}
      </label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy })}
      {hint && !error && (
        <p id={`${id}-hint`} className="mt-1.5 text-sm leading-snug text-ink-faint">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-cherry-deep">
          {error}
        </p>
      )}
    </div>
  );
}

type TextFieldProps = Omit<FieldProps, "children"> &
  Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "onChange" | "value"> & {
    value: string;
    onChange: (value: string) => void;
  };

export function TextField({ label, hint, error, optional, className, value, onChange, ...input }: TextFieldProps) {
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className}>
      {(field) => (
        <input
          {...input}
          {...field}
          className={cx(INPUT_CLASS, error && "border-cherry")}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

type TextAreaFieldProps = Omit<FieldProps, "children"> &
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "className" | "onChange" | "value"> & {
    value: string;
    onChange: (value: string) => void;
  };

export function TextAreaField({ label, hint, error, optional, className, value, onChange, rows, ...input }: TextAreaFieldProps) {
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className}>
      {(field) => (
        <textarea
          {...input}
          {...field}
          rows={rows ?? 4}
          className={cx(INPUT_CLASS, "leading-relaxed", error && "border-cherry")}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

type SelectFieldProps<Value extends string> = Omit<FieldProps, "children"> &
  Omit<SelectHTMLAttributes<HTMLSelectElement>, "className" | "onChange" | "value"> & {
    value: Value;
    onChange: (value: Value) => void;
    options: readonly { value: Value; label: string }[];
  };

export function SelectField<Value extends string>({
  label,
  hint,
  error,
  optional,
  className,
  value,
  onChange,
  options,
  ...select
}: SelectFieldProps<Value>) {
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className}>
      {(field) => (
        <select
          {...select}
          {...field}
          className={cx(INPUT_CLASS, "pr-8", error && "border-cherry")}
          value={value}
          onChange={(event) => onChange(event.target.value as Value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** Options for a select from one of the shared `{ key: "Label" }` vocabularies. */
export function optionsFrom<Key extends string>(labels: Record<Key, string>): { value: Key; label: string }[] {
  return (Object.keys(labels) as Key[]).map((value) => ({ value, label: labels[value] }));
}

interface AffixInputProps {
  id?: string;
  prefix?: string;
  suffix?: string;
  invalid?: boolean;
  text: string;
  onText: (text: string) => void;
  onBlur?: () => void;
  inputMode: "decimal" | "numeric";
  placeholder?: string;
  disabled?: boolean;
  describedBy?: string;
}

function AffixInput({ id, prefix, suffix, invalid, text, onText, onBlur, inputMode, placeholder, disabled, describedBy }: AffixInputProps) {
  return (
    <div
      className={cx(
        "flex items-stretch overflow-hidden rounded-md border bg-card focus-within:border-turf focus-within:outline-2 focus-within:outline-turf/35",
        invalid ? "border-cherry" : "border-ink/25",
        disabled && "bg-paper-deep",
      )}
    >
      {prefix && <span className="figure flex items-center border-r border-rule bg-paper px-2.5 text-sm text-ink-faint">{prefix}</span>}
      <input
        id={id}
        type="text"
        inputMode={inputMode}
        autoComplete="off"
        className="figure block w-full min-w-0 bg-transparent px-3 py-2 text-right text-[0.95rem] outline-none placeholder:text-ink-faint/60 disabled:text-ink-faint"
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(event) => onText(event.target.value)}
        onBlur={onBlur}
      />
      {suffix && <span className="flex items-center border-l border-rule bg-paper px-2.5 text-sm text-ink-faint">{suffix}</span>}
    </div>
  );
}

/**
 * Keeps what the user is typing separate from the parsed value, so "12." or an
 * empty box do not fight the keyboard. `format` is only applied when the value
 * changes from outside or the field loses focus.
 *
 * `parse` is told whether the box still holds the field's own formatting,
 * edited a keystroke at a time: "1,250" with a digit added is "1,2500", and
 * that comma is ours, not something the user typed. Once the user types a
 * comma, pastes, or types over a selection, the text is theirs.
 */
function useTypedNumber(value: number | null, format: (value: number) => string, parse: (text: string, ours: boolean) => number | null) {
  const [text, setText] = useState(() => (value === null ? "" : format(value)));
  const lastEmitted = useRef<number | null>(value);
  const ours = useRef(true);
  useEffect(() => {
    if (value !== lastEmitted.current) {
      lastEmitted.current = value;
      ours.current = true;
      setText(value === null ? "" : format(value));
    }
    // `format` is stable in practice; re-running on every render would reset the caret.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return {
    text,
    type(next: string, emit: (value: number | null) => void) {
      const typed = keystroke(text, next);
      if (typed === null || typed === ",") ours.current = false;
      setText(next);
      const parsed = next.trim() === "" ? null : parse(next, ours.current);
      lastEmitted.current = parsed;
      emit(parsed);
    },
    tidy() {
      if (lastEmitted.current === null) return;
      ours.current = true;
      setText(format(lastEmitted.current));
    },
  };
}

type NumericFieldProps = Omit<FieldProps, "children"> & {
  value: number | null;
  onChange: (value: number | null) => void;
  placeholder?: string;
  disabled?: boolean;
};

const centsToText = (cents: number) => {
  const whole = Math.trunc(Math.abs(cents) / 100).toLocaleString("en-US");
  const fraction = Math.abs(cents) % 100;
  return fraction === 0 ? whole : `${whole}.${fraction.toString().padStart(2, "0")}`;
};

/** Dollars in, integer cents out. */
export function MoneyField({ label, hint, error, optional, className, value, onChange, placeholder, disabled }: NumericFieldProps) {
  const typed = useTypedNumber(value, centsToText, (text, ours) => {
    // A comma the user types has to group thousands: "12,50" is not read as $1,250. The commas this field put in
    // when it tidied the amount are only for reading, so they do not get in the way of editing the digits.
    const cents = parseDollarsToCents(ours ? text.replace(/,/g, "") : text);
    return cents === null || cents < 0 ? null : cents;
  });
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className}>
      {(field) => (
        <AffixInput
          id={field.id}
          prefix="$"
          inputMode="decimal"
          invalid={Boolean(error)}
          describedBy={field["aria-describedby"]}
          text={typed.text}
          placeholder={placeholder ?? "0"}
          disabled={disabled}
          onText={(text) => typed.type(text, onChange)}
          onBlur={typed.tidy}
        />
      )}
    </Field>
  );
}

/** A percentage typed as "12.5", stored as basis points (1250). */
export function PercentField({ label, hint, error, optional, className, value, onChange, placeholder, disabled }: NumericFieldProps) {
  const typed = useTypedNumber(
    value,
    (bps) => (bps / 100).toFixed(2).replace(/\.?0+$/, ""),
    (text) => parsePercentToBps(text),
  );
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className}>
      {(field) => (
        <AffixInput
          id={field.id}
          suffix="%"
          inputMode="decimal"
          invalid={Boolean(error)}
          describedBy={field["aria-describedby"]}
          text={typed.text}
          placeholder={placeholder ?? "0"}
          disabled={disabled}
          onText={(text) => typed.type(text, onChange)}
          onBlur={typed.tidy}
        />
      )}
    </Field>
  );
}

/** A whole or decimal number with an optional unit after it. */
export function NumberField({
  label,
  hint,
  error,
  optional,
  className,
  value,
  onChange,
  placeholder,
  disabled,
  suffix,
  decimals = 0,
}: NumericFieldProps & { suffix?: string; decimals?: number }) {
  const typed = useTypedNumber(
    value,
    (number) => (decimals > 0 ? String(number) : Math.round(number).toLocaleString("en-US")),
    (text, ours) => {
      // As in MoneyField: the commas this field put in are only for reading, and one the user types has to group
      // thousands, so "2,5" is not read as 25.
      const number = parseTypedNumber(ours ? text.replace(/,/g, "") : text);
      if (number === null) return null;
      return decimals > 0 ? Number(number.toFixed(decimals)) : Math.round(number);
    },
  );
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className}>
      {(field) => (
        <AffixInput
          id={field.id}
          suffix={suffix}
          inputMode={decimals > 0 ? "decimal" : "numeric"}
          invalid={Boolean(error)}
          describedBy={field["aria-describedby"]}
          text={typed.text}
          placeholder={placeholder}
          disabled={disabled}
          onText={(text) => typed.type(text, onChange)}
          onBlur={typed.tidy}
        />
      )}
    </Field>
  );
}

export function Checkbox({
  checked,
  onChange,
  children,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={cx("flex items-start gap-3 text-sm leading-snug", disabled ? "text-ink-faint" : "cursor-pointer")}>
      <input
        type="checkbox"
        className="mt-0.5 size-4.5 shrink-0 rounded border-ink/40 accent-turf"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

/** A row of mutually exclusive choices, as buttons. */
export function Segmented<Value extends string>({
  value,
  onChange,
  options,
  label,
  size = "md",
}: {
  value: Value;
  onChange: (value: Value) => void;
  options: readonly { value: Value; label: string }[];
  label: string;
  size?: "sm" | "md";
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-lg border border-rule bg-paper-deep/60 p-1">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.value)}
            className={cx(
              "cursor-pointer rounded-md font-semibold transition-colors",
              size === "sm" ? "px-2.5 py-1 text-sm" : "px-3.5 py-1.5 text-sm",
              active ? "bg-card text-ink shadow-sm ring-1 ring-ink/15" : "text-ink-soft hover:text-ink",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

// --- tabs ----------------------------------------------------------------------------

export function Tabs<Value extends string>({
  value,
  onChange,
  tabs,
  label,
}: {
  value: Value;
  onChange: (value: Value) => void;
  tabs: readonly { value: Value; label: string; count?: number }[];
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="-mx-1 flex gap-1 overflow-x-auto border-b border-rule px-1">
      {tabs.map((tab) => {
        const active = tab.value === value;
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.value)}
            className={cx(
              "-mb-px cursor-pointer border-b-2 px-3 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors",
              active ? "border-cherry text-ink" : "border-transparent text-ink-faint hover:text-ink",
            )}
          >
            {tab.label}
            {tab.count !== undefined && tab.count > 0 && (
              <span className="figure ml-1.5 rounded-full bg-paper-deep px-1.5 py-0.5 text-xs text-ink-soft">{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// --- dialog ----------------------------------------------------------------------------

/** A modal built on the browser's own <dialog>: focus is trapped and Escape closes it. */
const DialogHoldContext = createContext<(holding: boolean) => void>(() => {});

/**
 * Keep the dialog around a form open while the form is saving. Closing it
 * then would throw the form away, and opening it again would show a fresh
 * form that could send the same money a second time.
 */
export function useHoldDialogOpen(saving: boolean): void {
  const setHolding = useContext(DialogHoldContext);
  useEffect(() => {
    setHolding(saving);
    return () => setHolding(false);
  }, [saving, setHolding]);
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [holding, setHolding] = useState(false);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(event) => {
        // Escape waits while a form inside is saving.
        if (holding) event.preventDefault();
      }}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog element itself.
        if (event.target === ref.current && !holding) onClose();
      }}
      className={cx(
        "m-auto w-[calc(100vw-2rem)] rounded-lg border border-rule bg-card p-0 text-ink shadow-2xl backdrop:backdrop-blur-[2px]",
        wide ? "max-w-3xl" : "max-w-lg",
      )}
    >
      {open && (
        <div className="flex max-h-[85dvh] flex-col">
          <div className="flex items-start justify-between gap-4 border-b border-rule px-5 py-4">
            <h2 className="text-xl font-semibold">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              disabled={holding}
              className="-mr-1 cursor-pointer rounded p-1 text-ink-faint hover:bg-paper-deep hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Close"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div className="overflow-y-auto px-5 py-5">
            <DialogHoldContext.Provider value={setHolding}>{children}</DialogHoldContext.Provider>
          </div>
        </div>
      )}
    </dialog>
  );
}

// --- tables ----------------------------------------------------------------------------

/**
 * Wraps a table so wide ledgers scroll sideways on a phone instead of breaking the page.
 * While the table does scroll, the wrapper takes keyboard focus, so the arrow keys can scroll it,
 * and carries `label` as its name. When everything fits, it is no stop for the Tab key.
 *
 * `relative` keeps screen-reader text inside the wrapper. A hidden column heading is positioned out of
 * the flow, and in a column past the screen's edge it would otherwise widen the whole page.
 */
export function TableScroll({ children, className, label }: { children: ReactNode; className?: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => setScrolls(box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    for (const child of box.children) observer.observe(child);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className={cx("relative -mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0", className)}
      {...(scrolls ? { tabIndex: 0, role: "region", "aria-label": label } : {})}
    >
      {children}
    </div>
  );
}

export const TH = "border-b border-ink/70 px-3 py-2 text-left text-xs font-semibold tracking-wide text-ink-faint uppercase first:pl-0 last:pr-0";
export const TD = "border-b border-rule-soft px-3 py-2.5 align-top text-sm first:pl-0 last:pr-0";
export const TD_NUM = `${TD} figure text-right whitespace-nowrap`;
export const TH_NUM = `${TH} text-right`;
