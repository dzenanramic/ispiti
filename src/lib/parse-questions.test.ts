import { describe, expect, it } from "vitest";
import * as parseQuestions from "@/lib/parse-questions";
import {
  countBlanks,
  normalizeArabicLigatures,
  normalizeBlankMarkers,
  parseQuestions as parse,
} from "@/lib/parse-questions";

// `normalizeArabicForMatch` je dio ugovora paralelne izmjene parsera; dok ta
// izmjena ne sleti, pristupamo joj preko namespace importa da ostali testovi
// u ovom fajlu i dalje rade, a njezini testovi padnu s jasnom porukom.
const withMatchNormalize = parseQuestions as typeof parseQuestions & {
  normalizeArabicForMatch?: (text: string) => string;
};

function normalizeForMatch(text: string): string {
  const fn = withMatchNormalize.normalizeArabicForMatch;
  if (typeof fn !== "function") {
    throw new Error(
      "normalizeArabicForMatch nije eksportovan iz @/lib/parse-questions",
    );
  }
  return fn(text);
}

describe("normalizeArabicLigatures", () => {
  it("ﷺ se razlaže u „صلى الله عليه وسلم“", () => {
    expect(normalizeArabicLigatures("ﷺ")).toBe("صلى الله عليه وسلم");
    expect(normalizeArabicLigatures("قال ﷺ: …")).toContain(
      "صلى الله عليه وسلم",
    );
  });

  it("﴿﴾ postaju obične zagrade", () => {
    expect(normalizeArabicLigatures("﴿1﴾")).toBe("(1)");
  });
});

describe("normalizeBlankMarkers", () => {
  it("tri tačke NISU praznina", () => {
    const normalized = normalizeBlankMarkers("Čekaj... malo");
    expect(normalized).toContain("...");
    expect(normalized).not.toContain("_____");
    expect(countBlanks("Čekaj... malo")).toBe(0);
  });

  it("[___] postaje standardna praznina", () => {
    expect(normalizeBlankMarkers("[___]")).toBe("_____");
  });

  it("oznaka i praznina razdvojene novim redom spajaju se u „_____ (n)“", () => {
    expect(normalizeBlankMarkers("( 2)\n_____")).toBe("_____ (2)");
  });

  it("obrnuti RTL oblik „(1)_____“ normalizuje se u „_____ (1)“", () => {
    expect(normalizeBlankMarkers("(1)_____")).toBe("_____ (1)");
  });
});

describe("normalizeArabicForMatch", () => {
  it("skida harekate: بِسُنَّتِي ≡ بسُنَّتِي", () => {
    expect(normalizeForMatch("بِسُنَّتِي")).toBe(normalizeForMatch("بسُنَّتِي"));
    expect(normalizeForMatch("بِسُنَّتِي")).not.toMatch(/[\u064B-\u065F\u0670]/);
  });

  it("skida tatweel (kashida): بســنتي ≡ بسنتي", () => {
    expect(normalizeForMatch("بسنــتي")).toBe(normalizeForMatch("بسنتي"));
  });

  it("ٱ (U+0671) mapira na ا: ٱلله ≡ الله", () => {
    expect(normalizeForMatch("ٱلله")).toBe(normalizeForMatch("الله"));
    expect(normalizeForMatch("ٱستوى")).toBe(normalizeForMatch("استوى"));
  });
});

describe("brojčani odgovori pri uvozu", () => {
  const single = (options: string[], answer: string) =>
    parse(
      [
        "1. Pitanje?",
        ...options.map((option, i) => `${"ABCD"[i]}) ${option}`),
        `Tačno: ${answer}`,
      ].join("\n"),
    );
  const cloze = (bank: string, answer: string) =>
    parse(`1. Broj je _____.\nRiječi: ${bank}\nTačno: ${answer}`);
  const multi = (bank: string, answers: string) =>
    parse(`1. _____ (1) i _____ (2).\nRiječi: ${bank}\nPraznine: ${answers}`);

  it("opcije 3, 4, 6 i „Tačno: 3“ daju jasnu grešku", () => {
    for (const answer of ["3", "3.", "3)"]) {
      const result = single(["3", "4", "6"], answer);
      expect(result.questions).toEqual([]);
      expect(result.errors).toEqual([
        'Pitanje 1: „3" je i redni broj i tekst druge opcije. Napiši slovo: A za „3" ili C za „6".',
      ]);
    }
  });

  it("tačka iza broja u opciji ne skriva dvosmislenost", () => {
    expect(single(["3.", "4.", "6."], "3").errors).toHaveLength(1);
  });

  it.each([
    [["3", "4", "6"], "A", 0],
    [["2", "3", "4"], "4", 2],
    [["1", "2", "3"], "2", 1],
    [["Isnad", "Matn", "Sened"], "3", 2],
  ])("opcije %j i „Tačno: %s“ biraju indeks %i", (options, answer, correct) => {
    const result = single(options, answer);
    expect(result.errors).toEqual([]);
    expect(result.questions[0]?.correct).toBe(correct);
  });

  it("dopuna s jednom prazninom: dvosmislen broj je greška, slovo prolazi", () => {
    const rejected = cloze("3, 4, 6", "3");
    expect(rejected.questions).toEqual([]);
    expect(rejected.errors[0]).toContain("Napiši slovo");
    expect(cloze("3, 4, 6", "A").questions[0]?.correct).toBe(0);
    expect(cloze("1, 2, 3", "2").questions[0]?.correct).toBe(1);
  });

  it("više praznina: greška navodi prazninu, slova prolaze", () => {
    const rejected = multi("3, 4, 6", "4; 3");
    expect(rejected.questions).toEqual([]);
    expect(rejected.errors[0]).toContain("praznina 2:");
    expect(multi("3, 4, 6", "B; A").questions[0]?.correct).toEqual([1, 0]);
    expect(multi("1, 2, 3", "3; 1").questions[0]?.correct).toEqual([2, 0]);
  });

  it("arapske opcije se i dalje porede bez harekata, a broj bira poziciju", () => {
    const options = ["بِسُنَّتِي", "ٱلله", "المَتْن"];
    expect(single(options, "بسنتي").questions[0]?.correct).toBe(0);
    expect(single(options, "الله").questions[0]?.correct).toBe(1);
    expect(single(options, "3").questions[0]?.correct).toBe(2);
    expect(cloze("السَّنَد، المَتْن", "المتن").questions[0]?.correct).toBe(1);
  });
});

describe("numerisana pitanja s crticom bez praznog reda", () => {
  const marks = ["–", "—", "="];

  it.each(marks)("drugo pitanje sa „%s“ poslije „Tačno:“ je zasebno", (mark) => {
    const result = parse(
      `1. Prvo pitanje?\nTačno: T\n2. Hadis ${mark} riječ Poslanika.\nTačno: N`,
    );
    expect(result.errors).toEqual([]);
    expect(result.questions.map((q) => [q.type, q.prompt, q.correct])).toEqual([
      ["tf", "Prvo pitanje?", true],
      ["tf", `Hadis ${mark} riječ Poslanika.`, false],
    ]);
  });

  it.each(marks)("drugo pitanje sa „%s“ poslije „Praznine:“ je zasebno", (mark) => {
    const result = parse(
      [
        "1. _____ (1) i _____ (2).",
        "Riječi: isnad, matn",
        "Praznine: isnad; matn",
        `2. Sened ${mark} isnad.`,
        "Tačno: T",
      ].join("\n"),
    );
    expect(result.errors).toEqual([]);
    expect(result.questions.map((q) => q.type)).toEqual(["cloze_multi", "tf"]);
    expect(result.questions[1]?.prompt).toBe(`Sened ${mark} isnad.`);
  });

  it.each([
    "Tacno: T",
    "tačno: T",
    "TAČNO - T",
    "Odgovor: T",
    "Answer: T",
    "Rješenje: T",
    "  Rjesenje: T",
  ])("red „%s“ završava pitanje kao i u parseru", (answer) => {
    const result = parse(`1. Prvo?\n${answer}\n2. A = B.\nTačno: T`);
    expect(result.errors).toEqual([]);
    expect(result.questions.map((q) => q.prompt)).toEqual(["Prvo?", "A = B."]);
  });

  it.each(["praznine", "Blankovi", "Popuni", "REDOM"])(
    "red „%s:“ završava pitanje kao i u parseru",
    (keyword) => {
      const result = parse(
        `1. Broj je _____.\nRiječi: 7, 8\n${keyword}: 7\n2. A = B.\nTačno: T`,
      );
      expect(result.errors).toEqual([]);
      expect(result.questions.map((q) => q.type)).toEqual(["cloze", "tf"]);
    },
  );

  it("parovi sa „=“ i crticom ostaju u povezivanju", () => {
    const result = parse(
      [
        "1. Prvo?",
        "Tačno: T",
        "2. Poveži.",
        "1) isnad = lanac",
        "2) matn – tekst",
        "3) sened — oslonac",
        "3. Posljednje?",
        "Tačno: N",
      ].join("\n"),
    );
    expect(result.errors).toEqual([]);
    expect(result.questions.map((q) => q.type)).toEqual(["tf", "matching", "tf"]);
    expect(result.questions[1]?.pairs).toEqual([
      { left: "isnad", right: "lanac" },
      { left: "matn", right: "tekst" },
      { left: "sened", right: "oslonac" },
    ]);
  });

  it("numerisan red u nezavršenom bloku i dalje pripada pitanju iznad", () => {
    const result = parse("1. Prvo pitanje\n2. Hadis – riječ\nTačno: T");
    expect(result.errors).toEqual([
      "Pitanje 1: povezivanje traži najmanje dva para.",
    ]);
  });

  it("arapski: pitanje s crticom je zasebno, a parovi ostaju zajedno", () => {
    const result = parse(
      [
        "1. السَّنَدُ هُوَ سِلْسِلَةُ الرُّوَاةِ.",
        "Tačno: T",
        "2. المَتْنُ – نَصُّ الحَدِيثِ.",
        "Tačno: T",
        "3. صِلِ الكَلِمَةَ بِمَعْنَاهَا.",
        "1) السَّنَد = lanac",
        "2) المَتْن — tekst",
      ].join("\n"),
    );
    expect(result.errors).toEqual([]);
    expect(result.questions.map((q) => q.type)).toEqual(["tf", "tf", "matching"]);
    expect(result.questions[1]?.prompt).toBe("المَتْنُ – نَصُّ الحَدِيثِ.");
    expect(result.questions[2]?.pairs).toEqual([
      { left: "السَّنَد", right: "lanac" },
      { left: "المَتْن", right: "tekst" },
    ]);
  });
});

it("odbijena pitanja vraća kao izvorni tekst, spreman za ispravku", () => {
  const bad = "2. Koliko?\nA) 3\nB) 4\nC) 6\nTačno: 3";
  const result = parse(`1. Prvo?\nTačno: T\n\n${bad}\n\n3. Treće?\nTačno: N`);
  expect(result.questions.map((q) => q.prompt)).toEqual(["Prvo?", "Treće?"]);
  expect(result.rejected).toEqual([bad]);
  const fixed = parse(result.rejected.join("\n\n").replace("Tačno: 3", "Tačno: A"));
  expect(fixed).toMatchObject({ questions: [{ correct: 0 }], errors: [], rejected: [] });
});
