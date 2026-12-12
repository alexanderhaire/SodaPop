/**
 * Controls the dark trading screens share: a sheet that rises over the page,
 * a small menu that drops from a button, and a row of tabs underlined like an
 * exchange's. Each works with a keyboard and a screen reader as well as a finger.
 */

import {
  useCallback,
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

/** Whether the reader asked for less motion, in which case sheets appear and go at once. */
const lessMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Longer than the slide out (styles.css), in case its end is never reported. */
const CLOSE_FALLBACK_MS = 320;

/**
 * A modal sheet on the browser's own <dialog>: focus stays inside it, Escape
 * or a tap outside closes it, and the page behind keeps still. It slides in,
 * and out again the way it came (styles.css, .slide-sheet), and on a phone a sheet
 * from the bottom, or one that fills the screen, can be pulled down by its top
 * bar to close. Render it inside the `.terminal` element so it takes the dark
 * colours.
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
  // What the sheet holds stays while it slides out, and goes once it has.
  const [shown, setShown] = useState(open);
  const visible = open || shown;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      setShown(true);
      // Opened again while sliding out: it turns back from where it is.
      delete dialog.dataset.closing;
      dialog.style.transition = "";
      if (!dialog.open) dialog.showModal();
      return;
    }
    if (!dialog.open) {
      delete dialog.dataset.closing;
      setShown(false);
      return;
    }
    let done = false;
    let timer = 0;
    const finish = () => {
      if (done) return;
      done = true;
      dialog.removeEventListener("transitionend", onEnd);
      window.clearTimeout(timer);
      dialog.close();
      delete dialog.dataset.closing;
      dialog.style.transition = "";
      dialog.style.translate = "";
      setShown(false);
    };
    const onEnd = (event: TransitionEvent) => {
      if (event.target === dialog && event.propertyName === "translate") finish();
    };
    if (lessMotion()) {
      finish();
      return;
    }
    // It slides out the way it came, then closes (styles.css, .slide-sheet[data-closing]).
    dialog.dataset.closing = "";
    dialog.addEventListener("transitionend", onEnd);
    timer = window.setTimeout(finish, CLOSE_FALLBACK_MS);
    return () => {
      dialog.removeEventListener("transitionend", onEnd);
      window.clearTimeout(timer);
    };
  }, [open]);
  // The page behind does not scroll while the sheet is open.
  useEffect(() => {
    if (!visible) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = before;
    };
  }, [visible]);

  // A tap outside lands on the dialog element itself, under the backdrop. It closes the sheet only if the press began and
  // ended there: a press that began in the sheet and slid off, as when selecting text, is also sent to the dialog element.
  const backdropPress = useRef({ began: false, ended: false });

  // Pulling a sheet down by its top bar closes it, as on a phone. The Close button, Escape and a tap outside do the same.
  const pull = useRef<{ from: number; moved: number; at: number } | null>(null);
  const letGo = () => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.style.transition = "";
    dialog.style.translate = "";
  };
  const onGrab = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (placement === "left" || event.pointerType === "mouse" || window.matchMedia("(min-width: 640px)").matches) return;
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
    const dialog = ref.current;
    const speed = pulled.moved / Math.max(event.timeStamp - pulled.at, 1);
    const closing = pulled.moved > 96 || (pulled.moved > 24 && speed > 0.5);
    if (closing && dialog && !lessMotion()) {
      // Let go far or fast enough, it carries on down from where the finger left it, without slowing first.
      dialog.dataset.closing = "";
      dialog.style.transition = "translate 200ms cubic-bezier(0.2, 0.6, 0.4, 1)";
      dialog.style.translate = "";
    } else {
      // Short of that, it springs back.
      letGo();
    }
    if (closing) onClose();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(event) => {
        // Escape slides the sheet out as the Close button does, rather than taking it away at once.
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        backdropPress.current = { began: event.target === ref.current, ended: false };
      }}
      onPointerUp={(event) => {
        backdropPress.current.ended = event.target === ref.current;
      }}
      onClick={(event) => {
        const press = backdropPress.current;
        backdropPress.current = { began: false, ended: false };
        if (event.target === ref.current && press.began && press.ended) onClose();
      }}
      className={cx(
        "slide-sheet overflow-hidden border border-term-line bg-term-panel p-0 text-ink shadow-2xl backdrop:bg-black/65",
        `slide-sheet-${placement}`,
        PLACEMENT[placement],
      )}
    >
      {visible && (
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
              placement === "bottom" && "touch-none pt-4 sm:pt-2.5",
              placement === "full" && "touch-none pt-[calc(env(safe-area-inset-top)+1rem)] sm:touch-auto sm:pt-2.5",
              placement === "left" && "pt-[max(0.625rem,env(safe-area-inset-top))]",
            )}
          >
            {placement !== "left" && (
              <span
                className={cx(
                  "absolute left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-ink-faint/60 sm:hidden",
                  placement === "full" ? "top-[calc(env(safe-area-inset-top)+0.375rem)]" : "top-1.5",
                )}
                aria-hidden
              />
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
  /** The heading of the run of choices it is in, for a long menu: "Market". */
  group?: string;
}

type ChoiceMenuProps<V extends string> = {
  /** What the button says: the current choice, or the menu's name. */
  label: string;
  /** The menu's name, such as "Chart type". Read after the label when they differ: "Candle, chart type". */
  name: string;
  choices: readonly Choice<V>[];
  /** Which edge of the button the menu lines up with, as far as the screen allows. */
  align?: "left" | "right";
  className?: string;
} & ({ multiple?: false; value: V; onChoose: (value: V) => void } | { multiple: true; values: readonly V[]; onToggle: (value: V) => void });

/** The least room between an open menu and either side of the screen. */
const MENU_MARGIN = 12;

/** A menu's choices in runs under the same heading, each with its place in the whole menu. */
function runsOf<V extends string>(choices: readonly Choice<V>[]): { group?: string; choices: { choice: Choice<V>; index: number }[] }[] {
  const runs: { group?: string; choices: { choice: Choice<V>; index: number }[] }[] = [];
  choices.forEach((choice, index) => {
    const last = runs.at(-1);
    if (last && last.group === choice.group) last.choices.push({ choice, index });
    else runs.push({ ...(choice.group ? { group: choice.group } : {}), choices: [{ choice, index }] });
  });
  return runs;
}

/**
 * A chip that opens a menu of choices: one at a time (the menu closes on a
 * choice) or several (each item turns on and off and the menu stays open).
 * The arrow keys move through the items, Escape closes the menu. The chip is
 * small, as on an exchange's phone screen, with a taller target than it shows.
 */
export function ChoiceMenu<V extends string>(props: ChoiceMenuProps<V>) {
  const [open, setOpen] = useState(false);
  // Where the open menu starts, from the chip's left edge: lined up with the chip, moved in as far as it must to stay on screen.
  const [left, setLeft] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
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

  // Placed before the menu is first painted, and again if the window changes size while it is open.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = box.current?.getBoundingClientRect();
      const list = menu.current;
      if (!anchor || !list) return;
      const width = list.offsetWidth;
      const preferred = props.align === "right" ? anchor.width - width : 0;
      const lowest = MENU_MARGIN - anchor.left;
      const highest = document.documentElement.clientWidth - MENU_MARGIN - width - anchor.left;
      setLeft(Math.round(Math.max(Math.min(preferred, highest), lowest)));
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, props.align]);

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
      {/* 28px tall with a 6px corner and 11px type on a phone, as an exchange's phone chips are (12px on a wide
          screen); the ::before makes the target 40px tall, and z-10 keeps that above the chart below. */}
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={props.name === props.label ? undefined : `${props.label}, ${props.name.charAt(0).toLowerCase()}${props.name.slice(1)}`}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className="press relative z-10 inline-flex h-7 cursor-pointer items-center gap-0.5 rounded-md bg-term-panel pr-1.5 pl-2 text-[0.6875rem] font-semibold whitespace-nowrap text-ink select-none before:absolute before:inset-x-0 before:-inset-y-1.5 hover:bg-term-raised aria-expanded:bg-term-raised lg:text-xs"
      >
        {props.label}
        <ChevronDown className={cx("size-3 shrink-0 transition-transform", open && "rotate-180")} strokeWidth={2.5} aria-hidden />
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={props.name}
          onKeyDown={onMenuKey}
          style={{ left }}
          className="menu-pop absolute top-full z-40 mt-1.5 max-h-[min(24rem,60dvh)] w-max max-w-[calc(100vw-1.5rem)] min-w-52 overflow-y-auto rounded-xl border border-term-line bg-term-raised py-1.5 shadow-2xl"
        >
          {runsOf(props.choices).map((run) => {
            const buttons = run.choices.map(({ choice, index }) => (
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
            ));
            return run.group ? (
              <div key={`group-${run.choices[0]!.index}`} role="group" aria-label={run.group}>
                <div aria-hidden className="px-3.5 pt-2.5 pb-1 text-[0.6875rem] font-semibold tracking-wide text-ink-faint uppercase">
                  {run.group}
                </div>
                {buttons}
              </div>
            ) : (
              buttons
            );
          })}
        </div>
      )}
    </div>
  );
}

// --- tabs underlined like an exchange's ----------------------------------------------------------------

/** Where a tab sits in its row, from the row's left edge. */
interface TabPlace {
  left: number;
  width: number;
}

export interface TabChoice<V extends string> {
  value: V;
  label: string;
  /** A number after the label, such as the open orders; left out when zero. */
  count?: number;
}

/**
 * A row of tabs with a bar under the chosen one, which slides to the next
 * choice. Each tab's id is `${idPrefix}-${value}`, for its panel's
 * aria-labelledby; the panel's id is `panelId`. The arrow keys, Home and End
 * move between tabs. A row too long for a narrow screen scrolls sideways, with
 * a fade at its right edge while tabs are hidden there; it sits on the page's
 * colour.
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
  // Where each tab sits in the row, and how wide the row is and what it holds, as the browser last laid them out.
  // They are measured in a ResizeObserver, which reports just after the browser lays out the page, so changing tabs
  // never makes it lay out the page again at once: the bar slides to where the chosen tab was measured.
  const row = useRef<HTMLDivElement>(null);
  const measured = useRef<{ places: ReadonlyMap<string, TabPlace>; clientWidth: number; scrollWidth: number } | null>(null);
  const chosenId = `${idPrefix}-${value}`;
  const chosen = useRef(chosenId);
  const [bar, setBar] = useState<TabPlace | null>(null);
  const shape = tabs.map((tab) => `${tab.value}:${tab.label}:${tab.count ?? ""}`).join("|");
  const placeBar = useCallback(() => {
    const spot = measured.current?.places.get(chosen.current) ?? null;
    setBar((current) => (current && spot && current.left === spot.left && current.width === spot.width ? current : spot));
  }, []);
  // The chosen tab, by a tap, a key or on arrival, comes whole into view in a row that scrolls, clear of the fade.
  const reveal = useCallback(
    (behavior: ScrollBehavior) => {
      const element = row.current;
      const layout = measured.current;
      const spot = layout?.places.get(chosen.current);
      if (!element || !layout || !spot || fill || layout.scrollWidth <= layout.clientWidth + 1) return;
      const margin = 12;
      const left = spot.left - margin;
      const right = spot.left + spot.width + margin - layout.clientWidth;
      if (element.scrollLeft > left) element.scrollTo({ left, behavior });
      else if (element.scrollLeft < right) element.scrollTo({ left: right, behavior });
    },
    [fill],
  );
  // The tabs as last brought into view: on arrival, once the row is on screen, the chosen tab is in view from the start,
  // and when the tabs change, as when a count appears and widens one, it is brought back into view.
  const revealedFor = useRef<string | null>(null);
  const revealKey = `${fill}|${shape}`;
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const tabElements = [...element.querySelectorAll<HTMLElement>('[role="tab"]')];
    const observer = new ResizeObserver(() => {
      measured.current = {
        places: new Map(tabElements.map((tab) => [tab.id, { left: tab.offsetLeft, width: tab.offsetWidth }])),
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
      };
      placeBar();
      if (revealedFor.current !== revealKey && element.clientWidth > 0) {
        const arriving = revealedFor.current === null;
        revealedFor.current = revealKey;
        reveal(arriving || lessMotion() ? "instant" : "smooth");
      }
    });
    observer.observe(element);
    for (const tab of tabElements) observer.observe(tab);
    return () => observer.disconnect();
  }, [revealKey, placeBar, reveal]);
  // A new choice: the bar slides under it at once, and in a row that scrolls the tab comes into view when the page is next drawn.
  const firstChoice = useRef(true);
  useLayoutEffect(() => {
    chosen.current = chosenId;
    placeBar();
    if (firstChoice.current) {
      firstChoice.current = false;
      return;
    }
    const frame = requestAnimationFrame(() => reveal(lessMotion() ? "instant" : "smooth"));
    return () => cancelAnimationFrame(frame);
  }, [chosenId, placeBar, reveal]);

  // Whether tabs are hidden past the right edge of a row that scrolls, as the figures row above the chart shows it.
  const [more, setMore] = useState(false);
  useEffect(() => {
    const element = row.current;
    if (!element || fill) return;
    const measure = () => setMore(element.scrollLeft + element.clientWidth < element.scrollWidth - 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const tab of element.querySelectorAll('[role="tab"]')) observer.observe(tab);
    element.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, [fill, shape]);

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
    <div className="relative">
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
              {selected && !bar && (
                <span
                  className="absolute inset-x-0 bottom-0 h-[3px] rounded-full bg-ink forced-colors:bg-[CanvasText] forced-colors:forced-color-adjust-none"
                  aria-hidden
                />
              )}
            </button>
          );
        })}
        {bar && (
          <span
            // With forced colours the bar keeps a system colour, so the chosen tab still shows.
            className="pointer-events-none absolute bottom-0 left-0 h-[3px] rounded-full bg-ink transition-[translate,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none forced-colors:bg-[CanvasText] forced-colors:forced-color-adjust-none"
            style={{ translate: `${bar.left}px 0`, width: bar.width }}
            aria-hidden
          />
        )}
      </div>
      {/* Above the row's hairline, so that runs on to the edge. */}
      {more && (
        <span
          className="pointer-events-none absolute top-0 right-0 bottom-px w-16 bg-linear-to-l from-term-bg to-transparent"
          aria-hidden
        />
      )}
    </div>
  );
}
