"use client";

import { useId, useLayoutEffect, useRef } from "react";
import { clsx } from "clsx";
import { isRtlText } from "@/lib/format";
import { MAX_TEXT_ANSWER_LENGTH } from "@/lib/quiz-limits";

/** Od ove dužine učenik vidi koliko mu je znakova ostalo. */
const COUNTER_FROM = Math.floor(MAX_TEXT_ANSWER_LENGTH * 0.9);

type Props = {
  /** `id` elementa sa tekstom pitanja; on je oznaka polja. */
  labelledBy: string;
  value: string;
  readOnly?: boolean;
  onChange: (next: string) => void;
  onBlur: () => void;
};

/** Slobodan odgovor: polje raste sa tekstom, smjer prati pismo. */
export function TextAnswer({
  labelledBy,
  value,
  readOnly = false,
  onChange,
  onBlur,
}: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const counterId = useId();
  const arabic = isRtlText(value);
  const showCounter = value.length >= COUNTER_FROM;

  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    // "auto" na trenutak skrati polje, pa bi stranica mogla skočiti.
    const scrollY = window.scrollY;
    field.style.height = "auto";
    const border = field.offsetHeight - field.clientHeight;
    field.style.height = `${field.scrollHeight + border}px`;
    if (window.scrollY !== scrollY) window.scrollTo(window.scrollX, scrollY);
  }, [value, arabic]);

  return (
    <div className="mt-3">
      <textarea
        ref={ref}
        rows={3}
        dir="auto"
        value={value}
        readOnly={readOnly}
        maxLength={MAX_TEXT_ANSWER_LENGTH}
        autoComplete="off"
        aria-labelledby={labelledBy}
        aria-describedby={showCounter ? counterId : undefined}
        placeholder="Napiši odgovor…"
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        className={clsx(
          "textarea block resize-none overflow-hidden",
          arabic && "font-arabic text-[18px]",
        )}
      />
      {showCounter ? (
        <p id={counterId} className="mt-1 text-right text-[0.72rem] text-muted">
          Preostalo znakova: {Math.max(0, MAX_TEXT_ANSWER_LENGTH - value.length)}
        </p>
      ) : null}
    </div>
  );
}
