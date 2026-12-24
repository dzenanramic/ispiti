"use client";

import { useEffect, useRef } from "react";
import { clsx } from "clsx";
import { ChevronDown, ChevronUp } from "lucide-react";
import { isRtlText } from "@/lib/format";

type Props = {
  /** Stavke, već izmiješane. */
  options: string[];
  /** za svako mjesto: indeks stavke ili -1. */
  value: number[];
  disabled?: boolean;
  onChange: (next: number[]) => void;
};

/**
 * Redanje bez prevlačenja: tap na stavku je stavlja na prvo slobodno mjesto,
 * tap na postavljenu je vraća, a strelice je pomjeraju gore i dolje.
 */
export function OrderingList({
  options,
  value,
  disabled = false,
  onChange,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  /** Dugme koje treba fokusirati poslije promjene (tastatura). */
  const focusRef = useRef<string | null>(null);

  // Ista stavka ne smije stajati na dva mjesta.
  const slots = options.map((_, position) => {
    const index = value[position] ?? -1;
    return index >= 0 && index < options.length && value.indexOf(index) === position
      ? index
      : -1;
  });
  const pool = options
    .map((_, index) => index)
    .filter((index) => !slots.includes(index));
  const placed = options.length - pool.length;

  useEffect(() => {
    const key = focusRef.current;
    if (!key) return;
    focusRef.current = null;
    rootRef.current
      ?.querySelector<HTMLButtonElement>(`[data-focus="${key}"]`)
      ?.focus({ preventScroll: true });
  });

  function place(optionIndex: number) {
    const position = slots.indexOf(-1);
    if (disabled || position === -1) return;
    const next = [...slots];
    next[position] = optionIndex;
    const at = pool.indexOf(optionIndex);
    const neighbour = pool[at + 1] ?? pool[at - 1];
    focusRef.current =
      neighbour === undefined ? `slot-${position}` : `pool-${neighbour}`;
    onChange(next);
  }

  function remove(position: number) {
    if (disabled) return;
    const next = [...slots];
    focusRef.current = `pool-${next[position]}`;
    next[position] = -1;
    onChange(next);
  }

  function move(position: number, step: -1 | 1) {
    const target = position + step;
    if (disabled || target < 0 || target >= slots.length) return;
    const next = [...slots];
    [next[position], next[target]] = [next[target], next[position]];
    const atEdge = target === 0 || target === slots.length - 1;
    const direction = (step === -1) !== atEdge ? "up" : "down";
    focusRef.current = `${direction}-${target}`;
    onChange(next);
  }

  const arrowClass =
    "grid h-11 w-11 shrink-0 place-items-center rounded-sm border border-rule bg-lift text-ink transition ease-out hover:border-forest active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <div ref={rootRef} className="mt-3">
      <ol className="space-y-2">
        {slots.map((optionIndex, position) => {
          const text = options[optionIndex];
          return (
            <li key={position} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="w-5 shrink-0 text-center font-data text-xs text-muted"
              >
                {position + 1}
              </span>
              {optionIndex >= 0 ? (
                <>
                  <button
                    type="button"
                    data-focus={`slot-${position}`}
                    disabled={disabled}
                    onClick={() => remove(position)}
                    aria-label={`Mjesto ${position + 1}: ${text}. Tapni da vratiš.`}
                    className="min-h-11 min-w-0 flex-1 rounded-sm border border-forest bg-forest-wash px-3 py-2 text-sm text-forest-deep transition ease-out active:scale-[0.97]"
                  >
                    <span
                      dir="auto"
                      className={clsx(
                        "block break-words text-start",
                        isRtlText(text) && "font-arabic text-[16px]",
                      )}
                    >
                      {text}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-focus={`up-${position}`}
                    disabled={disabled || position === 0}
                    onClick={() => move(position, -1)}
                    aria-label={`Pomjeri gore: ${text}`}
                    className={arrowClass}
                  >
                    <ChevronUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    data-focus={`down-${position}`}
                    disabled={disabled || position === slots.length - 1}
                    onClick={() => move(position, 1)}
                    aria-label={`Pomjeri dolje: ${text}`}
                    className={arrowClass}
                  >
                    <ChevronDown className="h-4 w-4" />
                  </button>
                </>
              ) : (
                <span className="flex min-h-11 flex-1 items-center rounded-sm border border-dashed border-rule bg-paper-deep px-3 text-xs text-muted">
                  <span className="sr-only">Mjesto {position + 1}: </span>
                  prazno
                </span>
              )}
            </li>
          );
        })}
      </ol>

      {pool.length > 0 ? (
        <div
          role="group"
          aria-label="Neraspoređene stavke"
          className="mt-3 space-y-1.5 bg-paper-deep p-2.5"
        >
          {pool.map((optionIndex) => (
            <button
              key={optionIndex}
              type="button"
              data-focus={`pool-${optionIndex}`}
              disabled={disabled}
              onClick={() => place(optionIndex)}
              className="min-h-11 w-full rounded-sm border border-rule bg-lift px-3 py-2 text-sm transition ease-out hover:border-forest active:scale-[0.97]"
            >
              <span
                dir="auto"
                className={clsx(
                  "block break-words text-start",
                  isRtlText(options[optionIndex]) && "font-arabic text-[16px]",
                )}
              >
                {options[optionIndex]}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      <p className="mt-2 text-[0.7rem] text-muted">
        {placed}/{options.length} poredano · tapni stavke redom; tap na
        postavljenu je vraća
      </p>
    </div>
  );
}
