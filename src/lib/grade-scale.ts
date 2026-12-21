import { percent } from "@/lib/format";

/**
 * Automatska ocjena iz procenta. Pragovi (41% = ocjena 2):
 * 1: 0–40%, 2: 41–55%, 3: 56–70%, 4: 71–85%, 5: 86–100%.
 * Nastavnik može ocjenu ručno promijeniti (attempts.gradeOverride).
 */
export const GRADE_THRESHOLDS: { grade: number; minPercent: number }[] = [
  { grade: 5, minPercent: 86 },
  { grade: 4, minPercent: 71 },
  { grade: 3, minPercent: 56 },
  { grade: 2, minPercent: 41 },
  { grade: 1, minPercent: 0 },
];

export function gradeFromPercent(pct: number): number {
  for (const t of GRADE_THRESHOLDS) if (pct >= t.minPercent) return t.grade;
  return 1;
}

export function autoGrade(score: number, max: number): number {
  return gradeFromPercent(percent(score, max));
}

/** Ručna ocjena nastavnika ako postoji, inače automatska iz procenta. */
export function effectiveGrade(
  score: number,
  max: number,
  override: number | null | undefined,
): number {
  return override ?? autoGrade(score, max);
}

export const GRADE_SCALE_LABEL = "1: 0–40% · 2: 41–55% · 3: 56–70% · 4: 71–85% · 5: 86–100%";
