import { describe, expect, it } from "vitest";
import {
  earnedPoints,
  isAnswerCorrect,
  isFullyCorrect,
  maxScore,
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
