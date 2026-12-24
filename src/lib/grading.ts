import type { CorrectValue, QuestionType } from "@/db/schema";
import type { QuestionPair } from "@/lib/types";
import { readTextAnswer } from "@/lib/text-answer";

export type QuestionForScore = {
  id: string;
  type: QuestionType;
  correct: CorrectValue;
  points: number;
  pairs?: QuestionPair[];
};

/**
 * Broj dijelova koji se boduju zasebno: praznine (`cloze_multi`), parovi
 * (`matching`) i mjesta u redoslijedu (`ordering`). Ostali tipovi su jedan dio.
 */
export function partsForQuestion(question: MaxScoreInput): number {
  if (question.type === "matching" && question.pairs) return question.pairs.length;
  if (
    (question.type === "cloze_multi" || question.type === "ordering") &&
    Array.isArray(question.correct)
  ) {
    return question.correct.length;
  }
  return 1;
}

/**
 * `points` je ukupno za pitanje, pa jedan dio nosi `points / broj dijelova`.
 * Stari redovi kod kojih `points` nije djeljiv brojem dijelova: 1 bod po dijelu.
 */
export function pointsPerPart(question: MaxScoreInput): number {
  const parts = partsForQuestion(question);
  const points = Number.isFinite(question.points) ? question.points : 1;
  if (parts <= 1) return points;
  return points >= parts && points % parts === 0 ? points / parts : 1;
}

/**
 * Bodovi za jedno pitanje:
 * - `matching`, `cloze_multi`, `ordering`: po tačnom dijelu (djelimično bodovanje),
 * - `text`: ono što je dao nastavnik (dok nije pregledano, 0),
 * - ostalo (`single`/`cloze`/`tf`): tačan odgovor donosi `question.points`.
 */
export function earnedPoints(
  question: QuestionForScore,
  value: unknown,
): number {
  if (question.type === "text") {
    const given = readTextAnswer(value)?.points ?? 0;
    return Math.min(Math.max(given, 0), maxPointsForQuestion(question));
  }
  if (question.type === "matching") {
    return countCorrectPairs(question.pairs ?? [], value) * pointsPerPart(question);
  }
  if (question.type === "cloze_multi" || question.type === "ordering") {
    // `ordering`: dio je mjesto na kojem stoji ispravna stavka.
    const correct = Array.isArray(question.correct) ? question.correct : [];
    return correctBlankCount(correct, value) * pointsPerPart(question);
  }
  return isAnswerCorrect(question.correct, value) ? pointsPerPart(question) : 0;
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

/** Maksimalni bodovi jednog pitanja; za sačuvane kvizove jednako `points`. */
export function maxPointsForQuestion(question: MaxScoreInput): number {
  const multiPart =
    (question.type === "matching" && question.pairs) ||
    ((question.type === "cloze_multi" || question.type === "ordering") &&
      Array.isArray(question.correct));
  if (multiPart) return partsForQuestion(question) * pointsPerPart(question);
  return Number.isFinite(question.points) ? question.points : 1;
}

/** Pitanje je „tačno" za matricu ako je zaradilo sve predviđene bodove. */
export function isFullyCorrect(question: QuestionForScore, value: unknown): boolean {
  return earnedPoints(question, value) >= maxPointsForQuestion(question);
}

export function isAnswerCorrect(correct: CorrectValue, value: unknown): boolean {
  // Uzorni odgovor (`text`) se ne poredi automatski; boduje ga nastavnik.
  if (typeof correct === "string") return false;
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
