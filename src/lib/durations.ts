/** Trajanje testa na jednom mjestu: ponuda u formama i granice na serveru. */
export const DURATION_MINUTES = [3, 5, 6, 10, 20, 30, 45];
export const DEFAULT_DURATION_SECONDS = 300;
export const MIN_DURATION_SECONDS = 120;
export const MAX_DURATION_SECONDS = 45 * 60;

export function clampDuration(seconds: number): number {
  if (!Number.isInteger(seconds)) return DEFAULT_DURATION_SECONDS;
  return Math.min(MAX_DURATION_SECONDS, Math.max(MIN_DURATION_SECONDS, seconds));
}
