import { useState, type ReactNode } from "react";
import { cx, Field } from "../ui.tsx";

/** A password box with a Show button, so a typing mistake can be seen instead of typed twice. */
export function PasswordField({
  label,
  hint,
  error,
  value,
  onChange,
  autoComplete,
  name,
  className,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
  name: string;
  className?: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(field) => (
        <div className="relative">
          <input
            {...field}
            name={name}
            type={shown ? "text" : "password"}
            autoComplete={autoComplete}
            autoCapitalize="none"
            spellCheck={false}
            maxLength={200}
            className={cx(
              "block w-full rounded-md border bg-card py-2 pr-16 pl-3 text-[0.95rem] text-ink",
              "focus:border-turf focus:outline-2 focus:outline-offset-0 focus:outline-turf/35",
              error ? "border-cherry" : "border-ink/25",
            )}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
          <button
            type="button"
            onClick={() => setShown((current) => !current)}
            aria-pressed={shown}
            aria-label={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            className="absolute inset-y-0 right-0 cursor-pointer rounded-r-md px-3 text-sm font-semibold text-turf hover:bg-turf-soft"
          >
            {shown ? "Hide" : "Show"}
          </button>
        </div>
      )}
    </Field>
  );
}
