import { describe, expect, it } from "vitest";
import {
  earnedPoints,
  isAnswerCorrect,
  isFullyCorrect,
  maxScore,
  partsForQuestion,
  pointsPerPart,
  scoreAnswers,
  type QuestionForScore,
} from "@/lib/grading";

const pairs3 = [
  { left: "أ", right: "A" },
  { left: "ب", right: "B" },
  { left: "ت", right: "C" },
];

describe("earnedPoints — povezivanje (matching)", () => {
  const question: QuestionForScore = {
    id: "m1",
    type: "matching",
    correct: true,
    points: 3,
    pairs: pairs3,
  };

  it("2 od 3 para tačna = 2 boda", () => {
    expect(earnedPoints(question, [0, 1, 0])).toBe(2);
  });

  it("sva 3 para = 3 boda, nijedan = 0", () => {
    expect(earnedPoints(question, [0, 1, 2])).toBe(3);
    expect(earnedPoints(question, [2, 0, 1])).toBe(0);
  });

  it("maxScore za matching je points pitanja", () => {
    const questions: QuestionForScore[] = [question];
    expect(maxScore(questions)).toBe(3);
  });
});

describe("earnedPoints — cloze_multi (djelimično po praznini)", () => {
  const question: QuestionForScore = {
    id: "c1",
    type: "cloze_multi",
    correct: [0, 1, 2, 3, 4],
    // Legacy vrijednost u bazi; maksimum se izvodi iz broja praznina.
    points: 1,
  };

  it("4 od 5 praznina tačne = 4 boda", () => {
    expect(earnedPoints(question, [0, 1, 2, 3, 0])).toBe(4);
  });

  it("sve praznine tačne = 5 bodova", () => {
    expect(earnedPoints(question, [0, 1, 2, 3, 4])).toBe(5);
  });

  it("maxScore je broj praznina (5), ne legacy points (1)", () => {
    const questions: QuestionForScore[] = [question];
    expect(maxScore(questions)).toBe(5);
  });

  it("potpuno tačno samo kad su sve praznine tačne", () => {
    expect(isFullyCorrect(question, [0, 1, 2, 3, 4])).toBe(true);
    expect(isFullyCorrect(question, [0, 1, 2, 3, 0])).toBe(false);
  });
});

describe("earnedPoints — ostali tipovi nose svoje bodove", () => {
  it("single sa points=2: tačan odgovor donosi 2 boda", () => {
    const question: QuestionForScore = {
      id: "s1",
      type: "single",
      correct: 1,
      points: 2,
    };
    expect(earnedPoints(question, 1)).toBe(2);
    expect(earnedPoints(question, 0)).toBe(0);
    const questions: QuestionForScore[] = [question];
    expect(maxScore(questions)).toBe(2);
  });

  it("tf: netačno = 0, tačno = points", () => {
    const question: QuestionForScore = {
      id: "t1",
      type: "tf",
      correct: true,
      points: 1,
    };
    expect(earnedPoints(question, false)).toBe(0);
    expect(earnedPoints(question, true)).toBe(1);
  });
});

describe("scoreAnswers — ukupni zbir", () => {
  it("zbraja bodove po dijelovima kroz sva pitanja", () => {
    const questions: QuestionForScore[] = [
      { id: "m1", type: "matching", correct: true, points: 3, pairs: pairs3 },
      { id: "c1", type: "cloze_multi", correct: [0, 1, 2, 3, 4], points: 1 },
      { id: "s1", type: "single", correct: 1, points: 2 },
      { id: "t1", type: "tf", correct: true, points: 1 },
    ];
    const answers = [
      { questionId: "m1", value: [0, 1, 0] }, // 2
      { questionId: "c1", value: [0, 1, 2, 3, 0] }, // 4
      { questionId: "s1", value: 1 }, // 2
      { questionId: "t1", value: false }, // 0
    ];
    expect(scoreAnswers(questions, answers)).toBe(8);
    expect(maxScore(questions)).toBe(11); // 3 + 5 + 2 + 1
  });
});

describe("isAnswerCorrect", () => {
  it("cloze_multi je tačan samo ako su sve praznine tačne", () => {
    expect(isAnswerCorrect([0, 1, 2], [0, 1, 2])).toBe(true);
    expect(isAnswerCorrect([0, 1, 2], [0, 1, 0])).toBe(false);
  });
});

describe("ukupni bodovi po dijelovima", () => {
  const cloze: QuestionForScore = { id: "c", type: "cloze_multi", correct: [0, 1, 2], points: 9 };

  it("3 praznine sa 9 bodova nose po 3", () => {
    expect(partsForQuestion(cloze)).toBe(3);
    expect(pointsPerPart(cloze)).toBe(3);
    expect(earnedPoints(cloze, [0, 1, 0])).toBe(6);
    expect(maxScore(cloze)).toBe(9);
    expect(isFullyCorrect(cloze, [0, 1, 2])).toBe(true);
    expect(isFullyCorrect(cloze, [0, 1, -1])).toBe(false);
  });

  it("povezivanje sa 6 bodova za 3 para", () => {
    const question: QuestionForScore = {
      id: "m",
      type: "matching",
      correct: true,
      points: 6,
      pairs: pairs3,
    };
    expect(earnedPoints(question, [0, 1, 0])).toBe(4);
    expect(maxScore(question)).toBe(6);
  });

  it("nedjeljivi stari bodovi: 1 po dijelu", () => {
    const legacy = { ...cloze, points: 10 };
    expect(pointsPerPart(legacy)).toBe(1);
    expect(earnedPoints(legacy, [0, 1, 2])).toBe(3);
    expect(maxScore(legacy)).toBe(3);
  });
});

describe("ordering", () => {
  const question: QuestionForScore = { id: "o", type: "ordering", correct: [2, 0, 1], points: 6 };

  it("boduje svako tačno mjesto", () => {
    expect(earnedPoints(question, [2, 0, 1])).toBe(6);
    expect(earnedPoints(question, [2, -1, -1])).toBe(2);
    expect(earnedPoints(question, [0, 1, 2])).toBe(0);
    expect(earnedPoints(question, undefined)).toBe(0);
    expect(maxScore(question)).toBe(6);
    expect(isFullyCorrect(question, [2, 0, 1])).toBe(true);
    expect(isAnswerCorrect(question.correct, [2, 0, 1])).toBe(true);
  });
});

describe("text", () => {
  const question: QuestionForScore = { id: "x", type: "text", correct: "uzor", points: 5 };

  it.each<[string, unknown, number]>([
    ["nepregledan", { text: "uzor", points: null }, 0],
    ["dodijeljeni bodovi", { text: "nešto", points: 3 }, 3],
    ["preko maksimuma", { text: "nešto", points: 50 }, 5],
    ["negativno", { text: "nešto", points: -2 }, 0],
    ["goli tekst", "uzor", 0],
    ["bez odgovora", undefined, 0],
  ])("%s", (_name, value, points) => {
    expect(earnedPoints(question, value)).toBe(points);
  });

  it("tačno je samo sa punim bodovima", () => {
    expect(isFullyCorrect(question, { text: "a", points: 5 })).toBe(true);
    expect(isFullyCorrect(question, { text: "a", points: 4 })).toBe(false);
    expect(isAnswerCorrect("uzor", "uzor")).toBe(false);
    expect(scoreAnswers([question], [{ questionId: "x", value: { text: "a", points: 4 } }])).toBe(4);
  });
});
