/**
 * Controls the dark trading screens share: a sheet that rises over the page,
 * a small menu that drops from a button, and a row of tabs underlined like an
 * exchange's. Each works with a keyboard and a screen reader as well as a finger.
 */

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { cx } from "../ui.tsx";

// --- a sheet over the page -----------------------------------------------------------------------

export type SheetPlacement = "bottom" | "full" | "left";

const PLACEMENT: Record<SheetPlacement, string> = {
  // Rises from the bottom of a phone; a box in the middle of a wider screen.
  bottom: "mx-0 mt-auto mb-0 max-h-[85dvh] w-full max-w-none rounded-t-2xl sm:m-auto sm:max-w-md sm:rounded-2xl",
  // Fills a phone's screen; a tall box in the middle of a wider screen.
  full: "m-0 h-dvh max-h-none w-full max-w-none sm:m-auto sm:h-[min(44rem,85dvh)] sm:max-w-lg sm:rounded-2xl",
  // A drawer from the left edge.
  left: "m-0 mr-auto h-dvh max-h-none w-[min(21rem,88vw)] max-w-none rounded-r-2xl",
};

/**
 * A modal sheet on the browser's own <dialog>: focus stays inside it, Escape
 * or a tap outside closes it, and the page behind keeps still. It slides in
 * (styles.css, .sheet), and on a phone a sheet from the bottom can be pulled
 * down by its top bar to close. Render it inside the `.terminal` element so
 * it takes the dark colours.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  placement = "bottom",
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  placement?: SheetPlacement;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  // The page behind does not scroll while the sheet is open.
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = before;
    };
  }, [open]);

  // Pulling a bottom sheet down by its top bar closes it, as on a phone. The Close button, Escape and a tap outside do the same.
  const pull = useRef<{ from: number; moved: number; at: number } | null>(null);
  const letGo = () => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.style.transition = "";
    dialog.style.translate = "";
  };
  const onGrab = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (placement !== "bottom" || event.pointerType === "mouse" || window.matchMedia("(min-width: 640px)").matches) return;
    if ((event.target as HTMLElement).closest("button")) return;
    pull.current = { from: event.clientY, moved: 0, at: event.timeStamp };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPull = (event: ReactPointerEvent<HTMLDivElement>) => {
    const dialog = ref.current;
    if (!pull.current || !dialog) return;
    pull.current.moved = Math.max(event.clientY - pull.current.from, 0);
    dialog.style.transition = "none";
    dialog.style.translate = `0 ${pull.current.moved}px`;
  };
  const onRelease = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pulled = pull.current;
    pull.current = null;
    if (!pulled) return;
    letGo();
    const speed = pulled.moved / Math.max(event.timeStamp - pulled.at, 1);
    if (pulled.moved > 96 || (pulled.moved > 24 && speed > 0.5)) onClose();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        // A tap on the backdrop lands on the dialog element itself.
        if (event.target === ref.current) onClose();
      }}
      className={cx(
        "sheet overflow-hidden border border-term-line bg-term-panel p-0 text-ink shadow-2xl backdrop:bg-black/65",
        `sheet-${placement}`,
        PLACEMENT[placement],
      )}
    >
      {open && (
        <div className={cx("flex flex-col", placement === "bottom" ? "max-h-[85dvh]" : "h-full")}>
          <div
            onPointerDown={onGrab}
            onPointerMove={onPull}
            onPointerUp={onRelease}
            onPointerCancel={() => {
              pull.current = null;
              letGo();
            }}
            className={cx(
              "relative flex shrink-0 items-center justify-between gap-3 border-b border-term-line px-4 py-2.5",
              placement === "bottom" ? "touch-none pt-4 sm:pt-2.5" : "pt-[max(0.625rem,env(safe-area-inset-top))]",
            )}
          >
            {placement === "bottom" && (
              <span className="absolute top-1.5 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-ink-faint/60 sm:hidden" aria-hidden />
            )}
            <h2 id={titleId} className="font-sans text-base font-semibold tracking-normal">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="press -mr-1.5 grid size-10 cursor-pointer place-items-center rounded-full text-ink-soft hover:bg-term-raised hover:text-ink"
              aria-label="Close"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
          {footer && <div className="shrink-0 border-t border-term-line">{footer}</div>}
          <div className="h-[env(safe-area-inset-bottom)] shrink-0" aria-hidden />
        </div>
      )}
    </dialog>
  );
}

// --- a menu that drops from a button ---------------------------------------------------------------

export interface Choice<V extends string> {
  value: V;
  label: string;
  /** A line under the label, when the label alone does not say enough. */
  hint?: string;
}

type ChoiceMenuProps<V extends string> = {
  /** What the button says: the current choice, or the menu's name. */
  label: string;
  /** The menu's name, such as "Chart type". Read before the label when they differ. */
  name: string;
  choices: readonly Choice<V>[];
  /** Which edge of the button the menu lines up with. */
  align?: "left" | "right";
  className?: string;
} & ({ multiple?: false; value: V; onChoose: (value: V) => void } | { multiple: true; values: readonly V[]; onToggle: (value: V) => void });

/**
 * A chip that opens a menu of choices: one at a time (the menu closes on a
 * choice) or several (each item turns on and off and the menu stays open).
 * The arrow keys move through the items, Escape closes the menu.
 */
export function ChoiceMenu<V extends string>(props: ChoiceMenuProps<V>) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const checked = (value: V) => (props.multiple ? props.values.includes(value) : props.value === value);
  const firstChecked = Math.max(
    props.choices.findIndex((choice) => checked(choice.value)),
    0,
  );

  useEffect(() => {
    if (!open) return;
    // On opening, the chosen item (or the first) takes focus.
    items.current[firstChecked]?.focus();
    const onDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
    // Focus moves only when the menu opens, not each time a choice changes.
  }, [open]);

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) button.current?.focus();
  };
  const choose = (value: V) => {
    if (props.multiple) {
      props.onToggle(value);
    } else {
      props.onChoose(value);
      close(true);
    }
  };
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = items.current.findIndex((item) => item === document.activeElement);
    const last = props.choices.length - 1;
    const move = (to: number) => {
      event.preventDefault();
      items.current[to]?.focus();
    };
    if (event.key === "ArrowDown") move(index >= last ? 0 : index + 1);
    else if (event.key === "ArrowUp") move(index <= 0 ? last : index - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(last);
    else if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "Tab") close(false);
  };

  return (
    <div ref={box} className={cx("relative", props.className)}>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={props.name === props.label ? undefined : `${props.name}: ${props.label}`}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className="press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-term-panel px-3 text-[0.9375rem] font-semibold whitespace-nowrap text-ink select-none hover:bg-term-raised aria-expanded:bg-term-raised"
      >
        {props.label}
        <ChevronDown className={cx("size-4 text-ink-soft transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={props.name}
          onKeyDown={onMenuKey}
          className={cx(
            "menu-pop absolute top-full z-40 mt-1.5 max-h-[min(24rem,60dvh)] w-max max-w-[calc(100vw-1.5rem)] min-w-52 overflow-y-auto rounded-xl border border-term-line bg-term-raised py-1.5 shadow-2xl",
            props.align === "right" ? "right-0" : "left-0",
          )}
        >
          {props.choices.map((choice, index) => (
            <button
              key={choice.value}
              ref={(element) => {
                items.current[index] = element;
              }}
              type="button"
              role={props.multiple ? "menuitemcheckbox" : "menuitemradio"}
              aria-checked={checked(choice.value)}
              tabIndex={-1}
              onClick={() => choose(choice.value)}
              className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left text-[0.9375rem] -outline-offset-2 hover:bg-term-line focus:bg-term-line"
            >
              <span className="min-w-0 flex-1">
                <span className="block">{choice.label}</span>
                {choice.hint && <span className="block text-xs text-ink-faint">{choice.hint}</span>}
              </span>
              <Check className={cx("size-4 shrink-0", checked(choice.value) ? "text-ink" : "invisible")} aria-hidden />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// --- tabs underlined like an exchange's ----------------------------------------------------------------

export interface TabChoice<V extends string> {
  value: V;
  label: string;
  /** A number after the label, such as the orders waiting; left out when zero. */
  count?: number;
}

/**
 * A row of tabs with a bar under the chosen one, which slides to the next
 * choice. Each tab's id is `${idPrefix}-${value}`, for its panel's
 * aria-labelledby; the panel's id is `panelId`. The arrow keys, Home and End
 * move between tabs.
 */
export function UnderlineTabs<V extends string>({
  label,
  tabs,
  value,
  onChange,
  idPrefix,
  panelId,
  fill,
  className,
}: {
  label: string;
  tabs: readonly TabChoice<V>[];
  value: V;
  onChange: (value: V) => void;
  idPrefix: string;
  panelId: string;
  /** The tabs share the width equally, as the two at the top of a phone screen do. */
  fill?: boolean;
  className?: string;
}) {
  // Where the bar sits: under the chosen tab, measured, so it can slide between tabs of any width.
  const row = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);
  const shape = tabs.map((tab) => `${tab.value}:${tab.label}:${tab.count ?? ""}`).join("|");
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const measure = () => {
      const chosen = element.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      setBar((current) => {
        if (!chosen) return null;
        const next = { left: chosen.offsetLeft, width: chosen.offsetWidth };
        return current && current.left === next.left && current.width === next.width ? current : next;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const tab of element.querySelectorAll('[role="tab"]')) observer.observe(tab);
    return () => observer.disconnect();
  }, [value, shape]);

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex((tab) => tab.value === value);
    let next: number;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault();
    const tab = tabs[next]!;
    onChange(tab.value);
    document.getElementById(`${idPrefix}-${tab.value}`)?.focus();
  };
  return (
    <div
      ref={row}
      role="tablist"
      aria-label={label}
      onKeyDown={onKey}
      className={cx(
        "relative flex border-b border-term-line px-4",
        fill ? "gap-4" : "gap-5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      {tabs.map((tab) => {
        const selected = tab.value === value;
        return (
          <button
            key={tab.value}
            id={`${idPrefix}-${tab.value}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.value)}
            className={cx(
              "relative shrink-0 cursor-pointer py-3 font-semibold whitespace-nowrap -outline-offset-2",
              fill ? "flex-1 text-[1.0625rem]" : "text-base",
              selected ? "text-ink" : "text-ink-faint hover:text-ink-soft",
            )}
          >
            {tab.label}
            {tab.count !== undefined && tab.count > 0 && <span className="figure ml-1.5 text-sm text-ink-soft">{tab.count}</span>}
            {selected && !bar && <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-full bg-ink" aria-hidden />}
          </button>
        );
      })}
      {bar && (
        <span
          className="pointer-events-none absolute bottom-0 left-0 h-[3px] rounded-full bg-ink transition-[translate,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{ translate: `${bar.left}px 0`, width: bar.width }}
          aria-hidden
        />
      )}
    </div>
  );
}
