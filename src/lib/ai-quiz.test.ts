import { describe, expect, it } from "vitest";
import {
  buildDraft,
  hasAnswerKey,
  readAiContent,
  shuffleOptions,
  splitPairs,
} from "@/lib/ai-quiz";
import {
  MAX_OPTION_LENGTH,
  MAX_OPTIONS,
  MAX_PAIRS,
  MAX_POINTS,
  MAX_QUESTIONS,
  MAX_TEXT_ANSWER_LENGTH,
} from "@/lib/quiz-limits";

/** rng = 0 daje poznatu rotaciju: [a, b, c, d] → [b, c, d, a]. */
const zero = () => 0;

const build = (questions: unknown[], extra: object = {}) =>
  buildDraft({ json: { questions, ...extra }, truncated: false }, zero)!;

const HADITH = "إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ";
const words = (n: number) => Array.from({ length: n }, (_, i) => `riječ${i}`);
const pairs = (n: number) =>
  words(n).map((left, i) => ({ left, right: `prijevod${i}` }));

describe("shuffleOptions", () => {
  it("preslikava tačan indeks", () => {
    expect(shuffleOptions(["a1", "b1", "c1", "d1"], 0, zero)).toEqual({
      options: ["b1", "c1", "d1", "a1"],
      correct: 3,
    });
  });

  it("preslikava niz po prazninama i čuva -1", () => {
    expect(shuffleOptions(["a1", "b1", "c1"], [0, -1, 2], zero)).toEqual({
      options: ["b1", "c1", "a1"],
      correct: [2, -1, 1],
    });
  });

  it("ne miješa opcije koje se pozivaju na druge", () => {
    for (const special of [
      "Sve navedeno",
      "Ništa od navedenog.",
      "A i B",
      "Tačni su odgovori a i c",
      "جَمِيعُ مَا سَبَقَ",
    ]) {
      const options = ["Prvo", "Drugo", special];
      expect(shuffleOptions(options, 2, zero)).toEqual({ options, correct: 2 });
    }
  });

  it("miješa obične opcije sa veznikom", () => {
    const options = ["Isnad i matn", "Sened i šerh", "Matn i tefsir"];
    expect(shuffleOptions(options, 0, zero).options).not.toEqual(options);
  });
});

describe("buildDraft", () => {
  it("miješa single i cloze_multi i čuva arapski tekst", () => {
    const prompt = "إِنَّمَا الْأَعْمَالُ بـِ_____ (1) وَإِنَّمَا مَا _____ (2)";
    const options = ["النِّيَّاتِ", "نَوَى", "بِالصَّدَقَةِ"];
    const { draft } = build([
      { type: "single", prompt: "Šta je ovo?", options, correct: 0 },
      { type: "cloze_multi", prompt, options, correct: [0, 1] },
    ]);
    const [single, cloze] = draft.questions;
    expect(single.options[single.correct as number]).toBe("النِّيَّاتِ");
    expect(single.correct).toBe(2);
    expect(cloze.prompt).toBe(prompt);
    expect((cloze.correct as number[]).map((i) => cloze.options[i])).toEqual([
      "النِّيَّاتِ",
      "نَوَى",
    ]);
    expect([...cloze.options].sort()).toEqual([...options].sort());
    expect(single.needsReview).toBeUndefined();
  });

  it("ne miješa tf i matching", () => {
    const { draft } = build([
      { type: "tf", prompt: HADITH, correct: false },
      { type: "matching", prompt: "Poveži.", correct: true, pairs: pairs(3) },
    ]);
    expect(draft.questions[0].correct).toBe(false);
    expect(draft.questions[1].pairs).toEqual(pairs(3));
  });

  it("nerazriješen odgovor je -1 i označen", () => {
    const { draft } = build([
      { type: "tf", prompt: "Tvrdnja jedan", correct: -1 },
      { type: "single", prompt: "Pitanje dva", options: ["x1", "y1"], correct: "?" },
      { type: "cloze", prompt: "Dopuni _____", options: ["x1", "y1"] },
      { type: "cloze_multi", prompt: "_____ i _____", options: ["x1", "y1"], correct: [-1, -1] },
      { type: "tf", prompt: "Tvrdnja pet", correct: true, needsReview: true },
    ]);
    expect(draft.questions.map((q) => q.correct)).toEqual([-1, -1, -1, [-1, -1], true]);
    expect(draft.questions.every((q) => q.needsReview)).toBe(true);
  });

  it("uklanja duple opcije kod single i označava", () => {
    const [q] = build([
      { type: "single", prompt: "Pitanje", options: ["نَوَى", "نَوَى", "صَامَ"], correct: 2 },
    ]).draft.questions;
    expect(q.options).toHaveLength(2);
    expect(q.options[q.correct as number]).toBe("صَامَ");
    expect(q.needsReview).toBe(true);
  });

  it("skraćuje opcije ali zadržava tačne", () => {
    const options = words(15);
    const { draft } = build([
      { type: "single", prompt: "Pitanje", options, correct: 14 },
      { type: "cloze_multi", prompt: "_____ i _____", options, correct: [13, 14] },
    ]);
    const [single, cloze] = draft.questions;
    expect(single.options).toHaveLength(MAX_OPTIONS);
    expect(single.options[single.correct as number]).toBe("riječ14");
    expect(cloze.options).toHaveLength(MAX_OPTIONS);
    expect((cloze.correct as number[]).map((i) => cloze.options[i])).toEqual([
      "riječ13",
      "riječ14",
    ]);
    expect(single.needsReview && cloze.needsReview).toBe(true);
  });

  it("predug tekst zadržava cijeli i označava", () => {
    const long = "نَ".repeat(MAX_OPTION_LENGTH);
    const [q] = build([
      { type: "single", prompt: "Pitanje", options: [long, "kratko"], correct: 0 },
    ]).draft.questions;
    expect(q.options).toContain(long);
    expect(q.needsReview).toBe(true);
  });

  it("preskače neispravno pitanje, a ostala ostaju", () => {
    const { draft, skippedTasks } = build(
      [
        { type: "drawing", prompt: "Nacrtaj shemu." },
        null,
        { type: "tf", prompt: HADITH, correct: true },
        { type: "tf", prompt: HADITH, correct: true },
      ],
      { skipped: [{ task: "7. zadatak", reason: "Crtanje." }] },
    );
    expect(draft.questions).toHaveLength(1);
    expect(draft.questions[0].prompt).toBe(HADITH);
    expect(skippedTasks.map((s) => s.task)).toEqual([
      "7. zadatak",
      "Nacrtaj shemu.",
      "Pitanje 2",
    ]);
  });

  it("ista uputa sa drugim parovima nije duplikat", () => {
    const { draft } = build([
      { type: "matching", prompt: "Poveži.", pairs: pairs(2) },
      { type: "matching", prompt: "Poveži.", pairs: pairs(3) },
    ]);
    expect(draft.questions).toHaveLength(2);
  });

  it(`višak preko ${MAX_QUESTIONS} pitanja prijavljuje`, () => {
    const { draft, skippedTasks } = build(
      words(MAX_QUESTIONS + 3).map((prompt) => ({ type: "tf", prompt, correct: true })),
    );
    expect(draft.questions).toHaveLength(MAX_QUESTIONS);
    expect(skippedTasks).toHaveLength(3);
  });
});

describe("splitPairs", () => {
  it("nikad ne ostavlja jedan par", () => {
    for (let n = 2; n <= 40; n += 1) {
      const groups = splitPairs(pairs(n));
      expect(groups.flat()).toEqual(pairs(n));
      expect(groups.every((g) => g.length >= 2 && g.length <= MAX_PAIRS)).toBe(true);
    }
    expect(splitPairs(pairs(9)).map((g) => g.length)).toEqual([5, 4]);
  });
});

describe("readAiContent", () => {
  const first = { type: "tf", prompt: `${HADITH} {\"}]`, correct: true };
  const cut =
    '{"title":"Hadis","skipped":[{"task":"7. zadatak","reason":"Esej."}],' +
    `"questions":[${JSON.stringify(first)},{"type":"single","prompt":"Pre`;

  it("spašava potpuna pitanja iz prekinutog JSON-a", () => {
    const content = readAiContent(cut, "length")!;
    const { draft, skippedTasks } = buildDraft(content)!;
    expect(draft.title).toBe("Hadis");
    expect(draft.questions.map((q) => q.prompt)).toEqual([first.prompt]);
    expect(skippedTasks.map((s) => s.task)).toEqual([
      "7. zadatak",
      "Ostatak dokumenta",
    ]);
  });

  it("bez finish_reason length ili bez potpunog pitanja vraća null", () => {
    expect(readAiContent(cut, "stop")).toBeNull();
    expect(readAiContent('{"questions":[{"type":"tf"', "length")).toBeNull();
  });
});

describe("harakati razlikuju odgovore (i'rab)", () => {
  const build = (question: object) =>
    buildDraft({ json: { questions: [question] }, truncated: false }, () => 0.999)!;

  it("opcije koje se razlikuju samo u harakatu ostaju", () => {
    const options = ["الْكِتَابُ", "الْكِتَابَ", "الْكِتَابِ"];
    const { draft } = build({
      type: "single", prompt: "Koji je oblik u nominativu?", options, correct: "الْكِتَابُ",
    });
    const [q] = draft.questions;
    expect([...q.options].sort()).toEqual([...options].sort());
    expect(q.options[q.correct as number]).toBe("الْكِتَابُ");
    expect(q.needsReview).toBe(true);
  });

  it("odgovor bez harakata je neodređen ako odgovara više opcija", () => {
    const { draft } = build({
      type: "single", prompt: "Koji je oblik u nominativu?",
      options: ["الْكِتَابُ", "الْكِتَابَ"], correct: "الكتاب",
    });
    expect(draft.questions[0]).toMatchObject({ correct: -1, needsReview: true });
  });

  it("povezivanje prihvata parove koji se razlikuju samo u harakatu", () => {
    const { draft } = build({
      type: "matching", prompt: "Poveži oblik s padežom.",
      pairs: [
        { left: "الْكِتَابُ", right: "nominativ" },
        { left: "الْكِتَابَ", right: "akuzativ" },
      ],
    });
    expect(draft.questions[0].pairs).toHaveLength(2);
  });
});

describe("hasAnswerKey", () => {
  it.each([
    "RJEŠENJE 1. ZADATKA: Arapski: (1) الرَّاشِدِينَ",
    "1. Pitanje?\nOdgovor / Rješenje: Umro je u Taifu.",
    "Pitanje\nTačno: B",
    "Odgovori:\n1. A\n2. C",
    "A) **isnad**\nB) matn\nA) **sened**\nA) **šerh**",
  ])("prepoznaje ključ: %s", (text) => expect(hasAnswerKey(text)).toBe(true));

  it.each([
    "Odgovor: ______________\n______________",
    "Odgovor:\n______________",
    "Zaokruži tačan odgovor: A) isnad B) matn",
    "Navedite četiri ključne tačke metodologije:\n1. ____",
    "Odgovori na pitanja: ukratko",
    "Dovoljan (2) | **Prag 40%**",
  ])("ne prepoznaje ključ: %s", (text) => expect(hasAnswerKey(text)).toBe(false));
});

describe("otvorena pitanja (text)", () => {
  const answer = `${HADITH}\nDjela se cijene prema namjerama.`;

  it("uzorni odgovor ostaje slovo po slovo, iz correct, answer ili modelAnswer", () => {
    const { draft } = build([
      { type: "text", prompt: "Navedi hadis o nijjetu.", correct: answer, options: null },
      { type: "text", prompt: "Šta je sened?", answer: "Lanac prenosilaca" },
      { type: "text", prompt: "Šta je matn?", correct: -1, modelAnswer: "Tekst hadisa" },
      { type: "text", prompt: "Navedi dvoje.", correct: ["prvo", "drugo"] },
      { type: "text", prompt: "Objasni nijjet.", correct: -1 },
    ]);
    expect(draft.questions.map((q) => q.correct)).toEqual([
      answer,
      "Lanac prenosilaca",
      "Tekst hadisa",
      "prvo\ndrugo",
      "",
    ]);
    expect(draft.questions.every((q) => q.options.length === 0)).toBe(true);
    expect(draft.questions.some((q) => q.needsReview)).toBe(false);
  });

  it("predug odgovor zadržava i označava; prazan ne traži potvrdu", () => {
    const long = "a".repeat(MAX_TEXT_ANSWER_LENGTH + 1);
    const [first, second] = build([
      { type: "text", prompt: "Prvi zadatak", correct: long },
      { type: "text", prompt: "Drugi zadatak", correct: "", needsReview: true },
    ]).draft.questions;
    expect(first).toMatchObject({ correct: long, needsReview: true });
    expect(second.needsReview).toBeUndefined();
  });
});

describe("redanje (ordering)", () => {
  const items = ["prvo", "drugo", "treće", "četvrto"];

  it("zadržava tačan red bez miješanja", () => {
    const [q] = build([
      { type: "ordering", prompt: "Poredaj.", options: items, correct: [0, 1, 2, 3] },
    ]).draft.questions;
    expect(q).toEqual({ type: "ordering", prompt: "Poredaj.", options: items, correct: [0, 1, 2, 3] });
  });

  it("izmiješan correct označava za provjeru", () => {
    const [q] = build([
      { type: "ordering", prompt: "Poredaj.", options: items, correct: [2, 0, 1, 3] },
    ]).draft.questions;
    expect(q).toMatchObject({ options: items, correct: [0, 1, 2, 3], needsReview: true });
  });

  it("preskače ponovljene, premalo i previše stavki", () => {
    const { draft, skippedTasks } = build([
      { type: "ordering", prompt: "Duple", options: ["a", "b", "a"] },
      { type: "ordering", prompt: "Jedna", options: ["a"] },
      { type: "ordering", prompt: "Previše", options: words(MAX_OPTIONS + 1) },
    ]);
    expect(draft.questions).toHaveLength(0);
    expect(skippedTasks.map((s) => s.task)).toEqual(["Duple", "Jedna", "Previše"]);
  });
});

describe("bodovi", () => {
  const blanks = { type: "cloze_multi", prompt: "_____ i _____ i _____", options: ["a", "b", "c"], correct: [0, 1, 2] };
  const single = { type: "single", prompt: "Pitanje", options: ["a", "b"], correct: 0 };
  const one = (question: object) => build([question]).draft.questions[0];

  it.each([
    [blanks, 9, 9, false],
    [blanks, 10, 9, true],
    [blanks, 1, 3, true],
    [blanks, 1000, 99, true],
    [single, 1.5, 2, true],
    [single, "1,5", 2, true],
    [single, "12", 12, false],
    [single, 500, MAX_POINTS, true],
  ])("%#: %j bodova", (question, points, expected, flagged) => {
    const q = one({ ...question, points });
    expect(q.points).toBe(expected);
    expect(Boolean(q.needsReview)).toBe(flagged);
  });

  it.each([undefined, null, 0, -2, "puno", ""])("neupotrebljivo (%j) izostavlja", (points) => {
    expect(one({ ...single, points })).not.toHaveProperty("points");
  });

  it("redanje i text", () => {
    expect(one({ type: "ordering", prompt: "Poredaj.", options: words(4), points: 6 }))
      .toMatchObject({ points: 8, needsReview: true });
    expect(one({ type: "text", prompt: "Objasni.", correct: "", points: 1.5 }))
      .toMatchObject({ points: 2, needsReview: true });
  });

  it("podijeljeno povezivanje dijeli bodove po paru", () => {
    const { draft } = build([{ type: "matching", prompt: "Poveži.", pairs: pairs(9), points: 18 }]);
    expect(draft.questions.map((q) => q.points)).toEqual([10, 8]);
    expect(draft.questions.some((q) => q.needsReview)).toBe(false);
    const rounded = build([{ type: "matching", prompt: "Poveži.", pairs: pairs(9), points: 12 }]);
    expect(rounded.draft.questions.map((q) => q.points)).toEqual([5, 4]);
    expect(rounded.draft.questions.every((q) => q.needsReview)).toBe(true);
    // Zbir preko granice jednog pitanja je u redu kad se podijeli na dva.
    const large = build([{ type: "matching", prompt: "Poveži.", pairs: pairs(12), points: 120 }]);
    expect(large.draft.questions.map((q) => q.points)).toEqual([60, 60]);
    expect(large.draft.questions.some((q) => q.needsReview)).toBe(false);
  });
});
