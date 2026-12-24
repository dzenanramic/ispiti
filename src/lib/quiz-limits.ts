/** Jedini izvor ograničenja za kviz: AI uvoz, editor, čuvanje i odgovori. */
export const MAX_QUESTIONS = 30;
export const MAX_OPTIONS = 12;
export const MAX_PAIRS = 8;
export const MAX_BLANKS = 12;
export const MAX_PROMPT_CHARS = 2000;
export const MAX_OPTION_CHARS = 200;
export const MAX_PAIR_CHARS = 300;

/** Ukupna veličina svih fajlova u jednom AI uvozu. */
export const MAX_UPLOAD_TOTAL_BYTES = 3.5 * 1024 * 1024;
export const MAX_UPLOAD_FILES = 10;

/** Slovo opcije: 0 → A, 1 → B … */
export function optionLetter(index: number): string {
  return index >= 0 && index < 26 ? String.fromCharCode(65 + index) : "?";
}
