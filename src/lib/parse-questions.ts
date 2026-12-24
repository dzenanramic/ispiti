import { MAX_OPTIONS, MAX_PAIRS, optionLetter } from "./quiz-limits";
import type { QuestionInput, QuestionPair } from "./types";

export type ParseResult = {
  questions: QuestionInput[];
  errors: string[];
  /** Izvorni tekst pitanja koja nisu uvezena zbog greške. */
  rejected: string[];
};

const ANSWER_RE =
  /^(?:ta[cč]no|tacno|answer|rje[sš]enje|rjesenje|odgovor)\s*[:\-]\s*(.+)$/i;
const BANK_RE = /^(?:rije[cč]i|rijeci|ponuda|bank|opcije)\s*[:\-]\s*(.+)$/i;
const BLANKS_RE =
  /^(?:praznine|blankovi|popuni|redom)\s*[:\-]\s*(.+)$/i;
const OPTION_RE = /^([A-Za-z])[.)]\s+(.+)$/;
/** Par za povezivanje: „1) arapski = bosanski" (grupa 2 = lijevo, 3 = desno). */
const PAIR_RE = /^\d{1,2}[.)]\s*([^=–—]+?)\s*(?:=>|–|—|=)\s*(.+)$/;
const BLANK_RE = /_{2,}/;

/**
 * Razne oznake praznine iz Word/arapskih dokumenata (podcrtana polja,
 * kashida `ـ` opetovana 3+, `[___]`) pretvara u standardnu `_____` da
 * brojanje i dijeljenje rade isto kao za podcrtana polja. Trotačka
 * (`...`, `…`) NIJE praznina — to je obična elipsa u tekstu.
 */
/**
 * Prezentacijske arapske ligature iz Word dokumenata (`ﷺ`, `ﷲ`, ornate
 * zagrade `﴿﴾`) razlaže u obične znakove. Ligatura `ﷺ` (U+FDFA) je izvan
 * opsega `[\u0600-\u06FF]` koji se koristi za prepoznavanje arapskog teksta,
 * pa se bez ovoga ponekad tretira kao latinični tekst i bidi-algoritam je
 * smjesti na pogrešno mjesto u rečenici, a neki fontovi je uopće nemaju.
 */
export function normalizeArabicLigatures(text: string): string {
  return text
    // Ligatura ﷺ iz Word PDF-ova ponekad stigne razložena i obrnuta po znakovima.
    .replace(/ملسو\s+هيلع\s+هللا\s+ىلص/g, "صلى الله عليه وسلم")
    .replace(/(^|[\s(:»"„])هللا(?=[\s).,;:»"”]|$)/g, "$1الله")
    .replace(/ﷺ/g, "صلى الله عليه وسلم")
    .replace(/ﷲ/g, "الله")
    .replace(/[﴿]/g, "(")
    .replace(/[﴾]/g, ")");
}

/**
 * Normalizacija za upoređivanje arapskog teksta (odgovor ↔ opcija/banka,
 * dedupe): NFKC, uklanja harakat/dijakritiku (U+064B–U+0652, U+0670),
 * tatweel (U+0640), pretvara ٱ (U+0671) u ا, kolapsira whitespace i
 * radi lowercase. Tekst s tashkeelom i bez njega daju isti ključ.
 */
export function normalizeArabicForMatch(input: string): string {
  return input
    .normalize("NFKC")
    .replace(/[ً-ْٰـ]/g, "")
    .replace(/ٱ/g, "ا")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Ključ za provjeru duplikata: razmaci i velika slova se zanemaruju, ali
 * harakati NE, jer su الْكِتَابُ i الْكِتَابَ u pitanju iz i'raba različiti odgovori.
 */
export function duplicateTextKey(input: string): string {
  return input.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("bs");
}

export function normalizeBlankMarkers(text: string): string {
  return normalizeArabicLigatures(text)
    .replace(/\[\s*(?:_{2,}|[ـ]{3,})\s*\]/g, "_____")
    // Obrnuti RTL redoslijed iz PDF ekstrakcije (unpdf): `(1)_____`, `1_____)`,
    // `(2_____` — oznaka je ispred praznine, a zagrade razdvojene viđenim
    // znakovima. Vraćamo u standardni oblik `_____ (1)` koji ostatak koda očekuje.
    .replace(/\(\s*(\d{1,2})\s*\)\s*(_{2,})/g, "_____ ($1)")
    .replace(/\(\s*(\d{1,2})\s*(_{2,})\s*\)?/g, "_____ ($1)")
    .replace(/(?<![\d(])(\d{1,2})\s*(_{2,})\s*\)/g, "_____ ($1)")
    .replace(/[ـ]{3,}/g, "_____");
}

/** Broj praznina (`_____`) u tekstu pitanja. */
export function countBlanks(prompt: string): number {
  return (normalizeBlankMarkers(prompt).match(/\_{2,}/g) ?? []).length;
}

/**
 * Ako tekst ima oznake `(1)`, `(2)` … ali i praznine, broj praznina mora da se
 * poklopi sa oznakama. Vraća broj praznina ili -1 ako se ne poklapaju.
 */
export function blankCountMatchesLabels(prompt: string): number {
  const blanks = countBlanks(prompt);
  if (blanks === 0) return 0;
  const labels = new Set(
    (prompt.match(/\(\s*\d{1,2}\s*\)/g) ?? []).map((m) =>
      Number.parseInt(m.replace(/\D/g, ""), 10),
    ),
  );
  if (labels.size === 0) return blanks;
  return labels.size === blanks ? blanks : -1;
}

/**
 * Neki generatori napišu `_____ (1)` a neki samo `(1)` bez praznine. Ovo
 * dodaje prazninu ispred svake oznake `(n)` ispred koje nema praznine, da
 * tekst uvijek ima onoliko praznina koliko ima oznaka.
 */
export function ensureBlanksForLabels(prompt: string): string {
  return prompt.replace(
    /(_{2,})?\s*\(\s*(\d{1,2})\s*\)/g,
    (_match: string, blank: string | undefined, label: string) =>
      blank ? `${blank} (${label})` : ` _____ (${label})`,
  );
}

/**
 * Dijeli tekst na dijelove oko praznina. Broj elemenata je `praznine + 1`.
 * Prazna ili nedostajuća praznina ruši poklapanje sa tačnim odgovorima, zato
 * gradnja UI-a uvijek ide preko `splitBlankSegments`.
 */
export function splitBlankSegments(prompt: string): string[] {
  return normalizeBlankMarkers(prompt).split(BLANK_RE);
}

/** Ispravlja redne brojeve u oznakama `(n)` prema stvarnom redu praznina. */
export function renumberBlankLabels(prompt: string): string {
  let index = 0;
  return prompt.replace(
    /(_{2,})\s*\(\s*\d{1,2}\s*\)|\(\s*\d{1,2}\s*\)(\s*_{2,})/g,
    (
      _match: string,
      blankBefore: string | undefined,
      blankAfter: string | undefined,
    ) => {
      index += 1;
      return blankBefore
        ? `${blankBefore} (${index})`
        : `(${index})${blankAfter ?? ""}`;
    },
  );
}


function parseTf(raw: string): boolean | null {
  const value = raw.trim().toLowerCase().replace(/[.!]+$/, "");
  if (["t", "tačno", "tacno", "true", "da", "1"].includes(value)) return true;
  if (["n", "netačno", "netacno", "false", "ne", "0"].includes(value)) return false;
  return null;
}

/** Broj koji je i redni broj jedne opcije i tekst neke druge. */
type AmbiguousAnswer = { byPosition: number; byText: number };

function ambiguousMessage(
  { byPosition, byText }: AmbiguousAnswer,
  options: string[],
): string {
  return `„${options[byText]}" je i redni broj i tekst druge opcije. Napiši slovo: ${optionLetter(byText)} za „${options[byText]}" ili ${optionLetter(byPosition)} za „${options[byPosition]}".`;
}

function optionIndex(
  raw: string,
  options: string[],
): number | AmbiguousAnswer | null {
  const value = raw.trim();

  const letter = /^([A-Za-z])[.)]?$/.exec(value)?.[1];
  if (letter) {
    const index = letter.toUpperCase().charCodeAt(0) - 65;
    return index >= 0 && index < options.length ? index : null;
  }

  const bare = (text: string) =>
    normalizeArabicForMatch(text).replace(/[.)]$/, "");
  const numeric = Number(value.replace(/[.)]$/, ""));
  if (Number.isInteger(numeric) && numeric >= 1 && numeric <= options.length) {
    const byPosition = numeric - 1;
    const byText = options.findIndex((option) => bare(option) === bare(value));
    // Ako je i opcija na toj poziciji isti tekst, nema dvosmislenosti.
    if (byText >= 0 && bare(options[byPosition] ?? "") !== bare(value)) {
      return { byPosition, byText };
    }
    return byPosition;
  }

  const exact = options.findIndex(
    (option) => normalizeArabicForMatch(option) === normalizeArabicForMatch(value),
  );
  return exact >= 0 ? exact : null;
}

function splitBlocks(input: string): string[] {
  const normalized = input.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  let blocks = normalized.split(/\n\s*\n+/).map((block) => block.trim());
  if (blocks.length === 1 && /\n\s*\d+[.)]\s+/.test(normalized)) {
    blocks = [];
    // Da li tekući blok već ima red „Tačno: …" ili „Praznine: …".
    let answered = false;
    for (const line of normalized.split("\n")) {
      const trimmed = line.trim();
      // Red sa parom („1) a = b") pripada pitanju iznad, ne počinje novo,
      // osim ako to pitanje već ima odgovor (tada je to pitanje s crticom).
      const startsQuestion =
        /^\s*\d+[.)]\s+/.test(line) && (answered || !PAIR_RE.test(trimmed));
      if (startsQuestion || blocks.length === 0) {
        blocks.push(line);
        answered = false;
      } else {
        blocks[blocks.length - 1] = `${blocks[blocks.length - 1]}\n${line}`;
      }
      answered ||= ANSWER_RE.test(trimmed) || BLANKS_RE.test(trimmed);
    }
    blocks = blocks.map((block) => block.trim()).filter(Boolean);
  }
  return blocks.filter(Boolean);
}

export function parseQuestions(input: string): ParseResult {
  const questions: QuestionInput[] = [];
  const errors: string[] = [];
  const blocks = splitBlocks(input);

  if (blocks.length === 0) {
    return { questions, errors: ["Nema teksta za uvoz."], rejected: [] };
  }

  const parseBlock = (block: string, blockIndex: number) => {
    const label = `Pitanje ${blockIndex + 1}`;
    const lines = block
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    const firstLine = lines.shift();
    if (!firstLine) return;

    let prompt = firstLine.replace(/^\s*\d+[.)]\s*/, "").trim();
    let answerRaw: string | null = null;
    let blanksRaw: string | null = null;
    let bank: string[] | null = null;
    const options: string[] = [];
    const pairs: QuestionPair[] = [];

    for (const line of lines) {
      const answerMatch = ANSWER_RE.exec(line);
      const blanksMatch = BLANKS_RE.exec(line);
      const bankMatch = BANK_RE.exec(line);
      const pairMatch = PAIR_RE.exec(line);
      const optionMatch = OPTION_RE.exec(line);

      if (answerMatch) {
        answerRaw = answerMatch[1].trim();
      } else if (blanksMatch) {
        blanksRaw = blanksMatch[1].trim();
      } else if (bankMatch) {
        bank = bankMatch[1]
          .split(/[,،]/)
          .map((word) => word.trim())
          .filter(Boolean);
      } else if (pairMatch) {
        const left = (pairMatch[1] ?? "").trim();
        const right = (pairMatch[2] ?? "").trim();
        if (!left || !right) {
          errors.push(`${label}: par „${line}" nema obje strane.`);
          return;
        }
        pairs.push({ left, right });
      } else if (optionMatch) {
        options.push(optionMatch[2].trim());
      } else if (options.length === 0 && !answerRaw) {
        // Nastavak pitanja u više redova.
        prompt = `${prompt} ${line}`.trim();
      }
    }

    if (!prompt) {
      errors.push(`${label}: nedostaje tekst pitanja.`);
      return;
    }

    if (pairs.length > 0) {
      if (pairs.length < 2) {
        errors.push(`${label}: povezivanje traži najmanje dva para.`);
        return;
      }
      if (pairs.length > MAX_PAIRS) {
        errors.push(`${label}: najviše parova za povezivanje: ${MAX_PAIRS}.`);
        return;
      }
      const lefts = new Set(pairs.map((pair) => duplicateTextKey(pair.left)));
      const rights = pairs.map((pair) => duplicateTextKey(pair.right));
      if (lefts.size !== pairs.length) {
        errors.push(`${label}: dvije stavke s lijeve strane su iste.`);
        return;
      }
      if (new Set(rights).size !== pairs.length) {
        errors.push(`${label}: dvije stavke s desne strane su iste.`);
        return;
      }
      questions.push({
        type: "matching",
        prompt,
        options: [],
        correct: true,
        pairs,
      });
      return;
    }

    const resolvedAnswer: string = blanksRaw ?? answerRaw ?? "";

    if (!resolvedAnswer) {
      errors.push(`${label}: nedostaje red „Tačno: …" ili „Praznine: …".`);
      return;
    }

    if (bank) {
      if (bank.length < 2) {
        errors.push(`${label}: potrebne su najmanje dvije ponuđene riječi.`);
        return;
      }
      if (bank.length > MAX_OPTIONS) {
        errors.push(`${label}: najviše ponuđenih riječi: ${MAX_OPTIONS}.`);
        return;
      }

      // Praznine: jedan odgovor po praznini, odvojen tačkom-zarezom.
      const parts = resolvedAnswer
        .split(/[;|]/)
        .map((part) => part.trim())
        .filter(Boolean);

      if (blanksRaw && parts.length > 1) {
        const matches = blankCountMatchesLabels(prompt);
        if (matches < 0) {
          errors.push(
            `${label}: broj praznina (_____) se ne poklapa sa brojem oznaka (1), (2)…`,
          );
          return;
        }
        if (matches !== parts.length) {
          errors.push(
            `${label}: ima ${matches} praznina, a ${parts.length} odgovora u redu „Praznine:".`,
          );
          return;
        }
        const answers: number[] = [];
        for (const [blankNumber, part] of parts.entries()) {
          let index = optionIndex(part, bank);
          if (index === null) {
            index = bank.findIndex(
              (word) => normalizeArabicForMatch(word) === normalizeArabicForMatch(part),
            );
            if (index < 0) index = null;
          }
          if (index !== null && typeof index === "object") {
            errors.push(
              `${label}: praznina ${blankNumber + 1}: ${ambiguousMessage(index, bank)}`,
            );
            return;
          }
          if (index === null) {
            errors.push(
              `${label}: praznina ${blankNumber + 1} („${part}") nije među ponuđenim riječima.`,
            );
            return;
          }
          answers.push(index);
        }
        const text = BLANK_RE.test(prompt) ? prompt : `${prompt} _____`;
        questions.push({
          type: "cloze_multi",
          prompt: text,
          options: bank,
          correct: answers,
        });
        return;
      }

      // Jedna praznina, jedna riječ.
      const single = parts[0] ?? resolvedAnswer;
      let correct = optionIndex(single, bank);
      if (correct !== null && typeof correct === "object") {
        errors.push(`${label}: ${ambiguousMessage(correct, bank)}`);
        return;
      }
      if (correct === null) {
        const found = bank.findIndex(
          (word) => normalizeArabicForMatch(word) === normalizeArabicForMatch(single),
        );
        if (found >= 0) correct = found;
      }
      if (correct === null || correct < 0) {
        errors.push(`${label}: tačan odgovor nije među ponuđenim riječima.`);
        return;
      }
      const clozePrompt = BLANK_RE.test(prompt) ? prompt : `${prompt} _____`;
      questions.push({ type: "cloze", prompt: clozePrompt, options: bank, correct });
      return;
    }

    if (options.length >= 2) {
      if (options.length > MAX_OPTIONS) {
        errors.push(`${label}: najviše opcija po pitanju: ${MAX_OPTIONS}.`);
        return;
      }
      const correct = optionIndex(resolvedAnswer, options);
      if (correct === null) {
        errors.push(`${label}: tačan odgovor mora biti slovo (A, B, …) ili tekst opcije.`);
        return;
      }
      if (typeof correct === "object") {
        errors.push(`${label}: ${ambiguousMessage(correct, options)}`);
        return;
      }
      questions.push({ type: "single", prompt, options, correct });
      return;
    }

    const tf = parseTf(resolvedAnswer);
    if (tf === null) {
      errors.push(`${label}: nema opcija, a odgovor nije prepoznat kao Tačno/Netačno.`);
      return;
    }
    questions.push({ type: "tf", prompt, options: [], correct: tf });
  };

  const rejected = blocks.filter((block, blockIndex) => {
    const before = questions.length;
    parseBlock(block, blockIndex);
    return questions.length === before;
  });

  return { questions, errors, rejected };
}

/** Zadržano za stare pozive; kod „Dopuni" vraća tekst prije i poslije praznine. */
export function splitClozePrompt(prompt: string): [string, string] {
  const match = BLANK_RE.exec(prompt);
  if (!match || match.index === undefined) {
    return [prompt, ""];
  }
  return [prompt.slice(0, match.index), prompt.slice(match.index + match[0].length)];
}
