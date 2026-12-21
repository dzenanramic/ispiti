"use client";

import { useState, useTransition } from "react";
import { setGradeOverrideAction } from "@/app/actions/sessions";

/** Nastavnik bira ocjenu; „Automatska (x)“ vraća prijedlog iz procenta. */
export function GradeSelect({
  sessionId,
  attemptId,
  auto,
  override,
}: {
  sessionId: string;
  attemptId: string;
  auto: number;
  override: number | null;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const value = override === null ? "auto" : String(override);
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <select
        aria-label="Ocjena"
        className="rounded-xs border border-rule bg-paper px-1.5 py-1 text-xs font-semibold disabled:opacity-50 print:hidden"
        disabled={pending}
        value={value}
        title={
          override === null
            ? `Automatska ocjena iz procenta: ${auto}`
            : `Ručno promijenjeno (automatski prijedlog: ${auto})`
        }
        onChange={(e) => {
          const fd = new FormData();
          fd.set("sessionId", sessionId);
          fd.set("attemptId", attemptId);
          fd.set("value", e.target.value);
          setError(null);
          start(async () => {
            try {
              const result = await setGradeOverrideAction(fd);
              if (!result.ok) setError(result.error);
            } catch {
              setError("Nije moguće sačuvati ocjenu.");
            }
          });
        }}
      >
        <option value="auto">Auto ({auto})</option>
        {[1, 2, 3, 4, 5].map((g) => (
          <option key={g} value={g}>
            {g}
          </option>
        ))}
      </select>
      {error ? (
        <span className="max-w-44 text-xs leading-snug text-pencil" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
