/**
 * Text a person copies out of a page: an address, a key, or a command for a
 * terminal. Each has a button that copies it, and where the browser will not
 * copy, selects it for copying by hand.
 */

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "./ui.tsx";

/** Copy text, or select it for copying by hand where the browser will not. */
export function CopyButton({ text, label, target }: { text: string; label: string; target?: () => HTMLElement | null }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      const element = target?.();
      if (element instanceof HTMLInputElement) element.select();
      else if (element) window.getSelection()?.selectAllChildren(element);
    }
  };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => void copy()}>
        {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        {copied ? "Copied" : label}
      </Button>
      <span className="sr-only" aria-live="polite">
        {copied ? "Copied." : ""}
      </span>
    </>
  );
}

export function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        id={id}
        ref={field}
        readOnly
        value={value}
        onFocus={(event) => event.currentTarget.select()}
        className="figure min-w-0 flex-1 basis-64 rounded-md border border-rule bg-paper px-3 py-2 text-sm text-ink"
      />
      <CopyButton text={value} label="Copy" target={() => field.current} />
    </div>
  );
}

/** A command to paste into a terminal. It wraps rather than scrolling, so all of it shows on a phone. */
export function Command({ text, label }: { text: string; label: string }) {
  const code = useRef<HTMLElement>(null);
  return (
    <div className="mt-2 rounded-md border border-rule bg-paper px-3 py-2.5">
      <code ref={code} className="figure block text-sm leading-relaxed break-words whitespace-pre-wrap text-ink">
        {text}
      </code>
      <div className="mt-2">
        <CopyButton text={text} label={label} target={() => code.current} />
      </div>
    </div>
  );
}
