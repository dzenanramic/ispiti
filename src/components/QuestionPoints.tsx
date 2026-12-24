"use client";

/**
 * Bodovi jednog pitanja. Kod pitanja s dijelovima (praznine, parovi, stavke)
 * upisuju se bodovi po dijelu, pa je zbir uvijek djeljiv brojem dijelova.
 */
export function QuestionPoints({
  label,
  ariaLabel,
  value,
  max,
  total,
  onChange,
}: {
  label: string;
  ariaLabel: string;
  /** Sadržaj polja; smije biti prazan dok nastavnik kuca. */
  value: string;
  max: number;
  /** Ukupni bodovi za pitanja s dijelovima; `undefined` za ostala. */
  total?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-rule-soft pt-3 text-[0.72rem] text-muted">
      <label className="flex items-center gap-2 font-semibold">
        {label}
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={max}
          step={1}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="input !w-20 !py-1.5 text-xs"
          aria-label={ariaLabel}
        />
      </label>
      {total !== undefined ? <span className="font-data">{total}</span> : null}
    </div>
  );
}
