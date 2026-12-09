import { useRef, useState } from "react";
import { FileText, Trash2, Upload } from "lucide-react";
import { api, errorMessage } from "../lib/api.ts";
import { Button, cx } from "./ui.tsx";

type Accept = "image" | "document" | "any";

const ACCEPT: Record<Accept, string> = {
  image: "image/jpeg,image/png,image/webp",
  document: "application/pdf",
  any: "image/jpeg,image/png,image/webp,application/pdf",
};

const HINT: Record<Accept, string> = {
  image: "JPEG, PNG or WebP, up to 10 MB. Location data is removed.",
  document: "PDF, up to 10 MB.",
  any: "PDF, JPEG, PNG or WebP, up to 10 MB.",
};

const isImage = (url: string) => /\.(jpe?g|png|webp)$/i.test(url);

/**
 * Picks a file, sends it to the server and hands back the stored address.
 * `value` is that address, or null when nothing is attached.
 */
export function UploadField({
  label,
  hint,
  value,
  onChange,
  accept = "any",
  optional,
  error,
  className,
}: {
  label: string;
  hint?: string;
  value: string | null;
  onChange: (url: string | null) => void;
  accept?: Accept;
  optional?: boolean;
  error?: string;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function send(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      const stored = await api.upload(file);
      onChange(stored.url);
    } catch (caught) {
      setProblem(errorMessage(caught));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  const shown = problem ?? error ?? null;
  return (
    <div className={className}>
      <p className="mb-1.5 flex items-baseline justify-between gap-3 text-sm font-semibold">
        <span>{label}</span>
        {optional && <span className="text-xs font-normal text-ink-faint">optional</span>}
      </p>
      <div className={cx("flex flex-wrap items-center gap-3 rounded-md border border-dashed bg-card/60 p-3", shown ? "border-cherry" : "border-ink/25")}>
        {value &&
          (isImage(value) ? (
            <img src={value} alt="" className="size-16 rounded border border-rule object-cover" />
          ) : (
            <a href={value} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-semibold text-turf hover:underline">
              <FileText className="size-4" aria-hidden /> Attached file
            </a>
          ))}
        <input
          ref={input}
          type="file"
          accept={ACCEPT[accept]}
          className="sr-only"
          aria-label={label}
          tabIndex={-1}
          onChange={(event) => void send(event.target.files?.[0])}
        />
        <Button variant="secondary" size="sm" busy={busy} onClick={() => input.current?.click()}>
          <Upload className="size-4" aria-hidden /> {value ? "Replace" : "Choose a file"}
        </Button>
        {value && !busy && (
          <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
            <Trash2 className="size-4" aria-hidden /> Remove
          </Button>
        )}
      </div>
      {shown ? (
        <p className="mt-1.5 text-sm font-medium text-cherry-deep" role="alert">
          {shown}
        </p>
      ) : (
        <p className="mt-1.5 text-sm leading-snug text-ink-faint">{hint ?? HINT[accept]}</p>
      )}
    </div>
  );
}
