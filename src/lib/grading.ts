import type { CorrectValue, QuestionType } from "@/db/schema";
import type { QuestionPair } from "@/lib/types";

export type QuestionForScore = {
  id: string;
  type: QuestionType;
  correct: CorrectValue;
  points: number;
  pairs?: QuestionPair[];
};

/**
 * Bodovi za jedno pitanje, i to po dijelovima:
 * - `matching`: 1 bod za svaki tačno spojen par,
 * - `cloze_multi`: 1 bod po tačnoj praznini (djelimično bodovanje),
 * - ostalo (`single`/`multiple`/`cloze`/`tf`): tačan odgovor donosi
 *   `question.points`, netačan 0.
 */
export function earnedPoints(
  question: QuestionForScore,
  value: unknown,
): number {
  if (question.type === "matching") {
    return countCorrectPairs(question.pairs ?? [], value);
  }
  if (question.type === "cloze_multi") {
    const total = Array.isArray(question.correct) ? question.correct.length : 0;
    const earned = correctBlankCount(question.correct, value);
    return Math.min(Math.max(earned, 0), total);
  }
  const points =
    typeof question.points === "number" && Number.isFinite(question.points)
      ? question.points
      : 1;
  return isAnswerCorrect(question.correct, value) ? points : 0;
}

/** Broj tačno spojenih parova. Odgovor je niz `desniIndex` po lijevom paru. */
export function countCorrectPairs(pairs: QuestionPair[], value: unknown): number {
  if (!Array.isArray(value)) return 0;
  return pairs.reduce(
    (total, _pair, index) => (value[index] === index ? total + 1 : total),
    0,
  );
}

type MaxScoreInput = {
  points: number;
  type?: QuestionType;
  correct?: CorrectValue;
  pairs?: QuestionPair[] | null;
};

/**
 * Maksimalni bodovi jednog pitanja: `matching` po broju parova,
 * `cloze_multi` po broju praznina, ostalo `points`.
 */
export function maxPointsForQuestion(question: MaxScoreInput): number {
  if (question.type === "cloze_multi" && Array.isArray(question.correct)) {
    return question.correct.length;
  }
  if (question.type === "matching" && question.pairs) {
    return question.pairs.length;
  }
  return typeof question.points === "number" && Number.isFinite(question.points)
    ? question.points
    : 1;
}

/** Pitanje je „tačno" za matricu ako je zaradilo sve predviđene bodove. */
export function isFullyCorrect(question: QuestionForScore, value: unknown): boolean {
  return earnedPoints(question, value) >= maxPointsForQuestion(question);
}

export function isAnswerCorrect(correct: CorrectValue, value: unknown): boolean {
  if (typeof correct === "boolean") return value === correct;

  if (Array.isArray(correct)) {
    if (!Array.isArray(value)) return false;
    if (value.length !== correct.length) return false;
    // Svaka praznina se boduje posebno: pitanje je tačno samo ako su sve
    // praznine tačne, kao i ranije kod ostalih tipova.
    return correct.every(
      (expected, index) =>
        Number.isInteger(expected) && value[index] === expected,
    );
  }

  return typeof value === "number" && Number.isInteger(value) && value === correct;
}

/** Broj tačnih praznina za više-prazninsko pitanje (za prikaz u rezultatima). */
export function correctBlankCount(correct: CorrectValue, value: unknown): number {
  if (!Array.isArray(correct)) return isAnswerCorrect(correct, value) ? 1 : 0;
  if (!Array.isArray(value)) return 0;
  return correct.reduce(
    (total, expected, index) => (value[index] === expected ? total + 1 : total),
    0,
  );
}

export function scoreAnswers(
  questions: QuestionForScore[],
  answers: { questionId: string; value: unknown }[],
): number {
  const byQuestion = new Map(answers.map((answer) => [answer.questionId, answer.value]));
  return questions.reduce((total, question) => {
    const value = byQuestion.get(question.id);
    return total + earnedPoints(question, value);
  }, 0);
}

/**
 * Maksimalni bodovi: za jedno pitanje ili zbir za niz pitanja.
 * Niz bez podataka o tipu i dalje sabira `points` (stari ugovor).
 */
export function maxScore(question: MaxScoreInput): number;
export function maxScore(questions: MaxScoreInput[]): number;
export function maxScore(input: MaxScoreInput | MaxScoreInput[]): number {
  if (!Array.isArray(input)) return maxPointsForQuestion(input);
  return input.reduce((total, question) => total + maxPointsForQuestion(question), 0);
}
