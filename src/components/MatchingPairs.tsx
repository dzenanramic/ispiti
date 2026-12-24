"use client";

import { useState } from "react";
import { clsx } from "clsx";
import { isRtlText } from "@/lib/format";

type Props = {
  left: string[];
  /** Server je već izmiješao kolonu; indeksi su redoslijed na ekranu. */
  right: string[];
  /** za svaki lijevi par: indeks u `right` ili -1. */
  value: number[];
  disabled?: boolean;
  onChange: (next: number[]) => void;
};

/**
 * Povezivanje parova: učenik tapne stavku lijevo, pa njenu stavku desno.
 * Desna kolona stiže izmiješana, pa se odgovor ne može pogoditi po redu.
 */
export function MatchingPairs({
  left,
  right,
  value,
  disabled = false,
  onChange,
}: Props) {
  const [activeLeft, setActiveLeft] = useState<number | null>(0);
  const current = Array.from({ length: left.length }, (_, i) => value[i] ?? -1);
  const connected = current.filter((index) => index >= 0).length;

  /** Koji lijevi par drži desnu stavku `rightIndex`? `-1` = nijedan. */
  function leftFor(rightIndex: number): number {
    return current.indexOf(rightIndex);
  }

  function tapLeft(pairIndex: number) {
    if (disabled) return;
    // Tap na već spojen par ga raskida i čini ga aktivnim.
    if (current[pairIndex] >= 0) {
      const next = [...current];
      next[pairIndex] = -1;
      onChange(next);
    }
    setActiveLeft(pairIndex);
  }

  function tapRight(rightIndex: number) {
    if (disabled || activeLeft === null) return;
    const next = [...current];
    // Ako je ovu desnu stavku imao drugi par, taj se par odvezuje.
    const heldBy = next.indexOf(rightIndex);
    if (heldBy !== -1) next[heldBy] = -1;
    next[activeLeft] = rightIndex;
    onChange(next);

    const upcoming = next.findIndex((index, i) => i > activeLeft && index < 0);
    setActiveLeft(upcoming !== -1 ? upcoming : null);
  }

  return (
    <div className="mt-2">
      <div className="grid grid-cols-2 gap-2">
        <p className="text-[0.7rem] font-medium text-muted">Lijevo</p>
        <p className="text-[0.7rem] font-medium text-muted">Desno</p>
      </div>

      <div className="mt-1 grid grid-cols-2 gap-2">
        {/* Lijeva kolona — uvijek u izvornom redu. */}
        <div className="space-y-2">
          {left.map((text, index) => {
            const linked = current[index] >= 0;
            const active = activeLeft === index;
            const rtl = isRtlText(text);
            return (
              <button
                key={index}
                type="button"
                disabled={disabled}
                onClick={() => tapLeft(index)}
                dir="auto"
                className={clsx(
                  "flex min-h-11 w-full items-center gap-1.5 rounded-sm border px-2 py-2 text-left text-sm transition ease-out active:scale-[0.97]",
                  rtl && "font-arabic text-[15px]",
                  active
                    ? "border-forest bg-forest-wash ring-2 ring-forest"
                    : linked
                      ? "border-forest bg-forest-wash text-forest-deep"
                      : "border-rule bg-lift hover:border-forest",
                )}
                aria-pressed={active}
              >
                <span className="shrink-0 font-data text-[0.65rem] text-muted">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1">{text}</span>
              </button>
            );
          })}
        </div>

        {/* Desna kolona — izmiješana. */}
        <div className="space-y-2">
          {right.map((text, rightIndex) => {
            const heldBy = leftFor(rightIndex);
            const rtl = isRtlText(text);
            return (
              <button
                key={rightIndex}
                type="button"
                disabled={disabled}
                onClick={() => tapRight(rightIndex)}
                dir="auto"
                className={clsx(
                  "flex min-h-11 w-full items-center gap-1.5 rounded-sm border px-2 py-2 text-left text-sm transition ease-out active:scale-[0.97]",
                  rtl && "font-arabic text-[15px]",
                  heldBy >= 0
                    ? "border-forest bg-forest-wash text-forest-deep"
                    : "border-rule bg-lift hover:border-forest",
                )}
              >
                <span className="min-w-0 flex-1">{text}</span>
                {heldBy >= 0 ? (
                  <span
                    className="grid h-5 w-5 shrink-0 place-items-center rounded-none border border-forest bg-forest text-[0.6rem] font-bold text-paper"
                    title={`Spojeno sa ${heldBy + 1}`}
                  >
                    {heldBy + 1}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <p className="mt-2 text-[0.7rem] text-muted">
        {connected}/{left.length} povezano · tapni stavku lijevo, pa njenu
        stavku desno
      </p>
    </div>
  );
}
