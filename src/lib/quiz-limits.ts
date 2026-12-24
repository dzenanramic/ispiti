/**
 * Granice kviza na jednom mjestu: koriste ih AI uvoz, šablonski uvoz, editor,
 * čuvanje i studentska ruta. Fajl nema uvoza, pa radi i na klijentu i na serveru.
 *
 * Granice čuvanja ne smanjivati: postojeći kviz se više ne bi mogao urediti.
 */
export const MAX_QUESTIONS = 50;
/** Opcije odnosno riječi u banci jednog pitanja. */
export const MAX_OPTIONS = 12;
export const MAX_PAIRS = 8;

/** Najviše bodova za jedno pitanje. */
export const MAX_POINTS = 100;
/** Slobodan odgovor učenika i uzorni odgovor nastavnika. */
export const MAX_TEXT_ANSWER_LENGTH = 3000;

export const MAX_TITLE_LENGTH = 160;
export const MAX_LESSON_LENGTH = 200;
export const MAX_PROMPT_LENGTH = 2000;
export const MAX_OPTION_LENGTH = 200;
export const MAX_PAIR_SIDE_LENGTH = 300;

/** Slovna oznaka opcije: 0 → A, 1 → B, … */
export function optionLetter(index: number): string {
  return String.fromCharCode(65 + index);
}
