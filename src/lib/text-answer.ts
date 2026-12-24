/**
 * Slobodan (napisan) odgovor kako se čuva u `answers.value`. `points: null`
 * znači da ga nastavnik još nije pregledao. Učenik šalje i dobija samo `text`.
 */
export type StoredTextAnswer = { text: string; points: number | null };

export function readTextAnswer(value: unknown): StoredTextAnswer | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { text, points } = value as { text?: unknown; points?: unknown };
  if (typeof text !== "string") return null;
  return { text, points: typeof points === "number" ? points : null };
}

/** Napisan odgovor koji čeka nastavnika. Prazan odgovor nosi 0 i ne čeka. */
export function isTextPending(value: unknown): boolean {
  const answer = readTextAnswer(value);
  return answer !== null && answer.points === null && answer.text.trim() !== "";
}
