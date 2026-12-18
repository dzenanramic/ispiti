export const SCHOOL_TZ = "Europe/Sarajevo";

export const TERMS = ["1. polugodište", "2. polugodište"] as const;
export type Term = (typeof TERMS)[number];

export function currentSchoolYear(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SCHOOL_TZ,
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  return month >= 9 ? `${year}/${year + 1}` : `${year - 1}/${year}`;
}

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "maj",
  "jun",
  "jul",
  "avg",
  "sep",
  "okt",
  "nov",
  "dec",
];

/**
 * Datum dijelimo ručno iz `en-GB` dijelova: bosanski locale nije isti u
 * Node ICU-u i u svakom browseru, pa bi server i klijent dali različit tekst
 * i izazvali hydration mismatch.
 */
function dateParts(value: Date | string) {
  const date = typeof value === "string" ? new Date(value) : value;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: SCHOOL_TZ,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";

  return {
    year: get("year"),
    month: Number(get("month")),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}

function formattedDate(value: Date | string): string {
  const { year, month, day } = dateParts(value);
  return `${day}. ${MONTHS[month - 1] ?? ""} ${year}.`;
}

export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const { hour, minute } = dateParts(value);
  return `${formattedDate(value)} u ${hour}:${minute}`;
}

export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  return formattedDate(value);
}

export function formatTime(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const { hour, minute } = dateParts(value);
  return `${hour}:${minute}`;
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function statusLabel(status: string): string {
  if (status === "lobby") return "Čeka početak";
  if (status === "active") return "U toku";
  return "Završen";
}

export function percent(score: number, max: number): number {
  if (max <= 0) return 0;
  return Math.round((score / max) * 100);
}

export function pluralBs(
  count: number,
  one: string,
  few: string,
  many: string,
): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return few;
  return many;
}

export function testWord(count: number): string {
  return pluralBs(count, "test", "testa", "testova");
}

export function pointWord(count: number): string {
  return pluralBs(count, "bod", "boda", "bodova");
}

export function questionWord(count: number): string {
  return pluralBs(count, "pitanje", "pitanja", "pitanja");
}

export function studentWord(count: number): string {
  return pluralBs(count, "učenik", "učenika", "učenika");
}

export function classWord(count: number): string {
  return pluralBs(count, "odjeljenje", "odjeljenja", "odjeljenja");
}

export function initials(name: string): string {
  const parts = name
    .replace(/^(prof\.?|dr\.?|mr\.?|ms\.?)\s+/i, "")
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0][0]?.toUpperCase() ?? "?";
  return `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.toUpperCase();
}

const RTL_CHARS = /[\u0591-\u07FF\uFB1D-\uFDFF\uFE70-\uFEFF]/g;

function rtlLatinCounts(text: string): { rtl: number; latin: number } {
  return {
    rtl: (text.match(RTL_CHARS) ?? []).length,
    latin: (text.match(/[A-Za-z]/g) ?? []).length,
  };
}

/** Istina kad u tekstu prevladava RTL pismo (npr. arapski). */
export function isRtlText(text: string): boolean {
  const { rtl, latin } = rtlLatinCounts(text);
  return rtl > 0 && rtl >= latin;
}

/** Smjer pasusa prema prevladavajućem pismu. */
export function textDirection(text: string): "rtl" | "ltr" {
  return isRtlText(text) ? "rtl" : "ltr";
}
