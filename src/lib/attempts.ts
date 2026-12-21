import { and, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { answers, attempts, questions } from "@/db/schema";
import { earnedPoints, isFullyCorrect, scoreAnswers } from "./grading";

export type SubmitReason = "student" | "time" | "left" | "closed" | "manual";

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Zaključuje pokušaj unutar postojeće transakcije (`tx`): ponovo čita
 * pokušaj i odgovore, pa uslovno upisuje rezultat (`status != 'submitted'`).
 * Ako je pokušaj već predan (ili ga je druga transakcija upravo zaključila),
 * vraća postojeći bod i ne dira `score`/`submittedAt`/`submitReason`.
 */
export async function finalizeAttemptTx(
  tx: DbTransaction,
  attemptId: string,
  quizId: string,
  submitReason: SubmitReason = "student",
): Promise<number> {
  const [attempt] = await tx
    .select({ status: attempts.status, score: attempts.score })
    .from(attempts)
    .where(eq(attempts.id, attemptId))
    .limit(1);

  if (!attempt) return 0;
  if (attempt.status === "submitted") return attempt.score;

  const quizQuestions = await tx
    .select({
      id: questions.id,
      type: questions.type,
      correct: questions.correct,
      points: questions.points,
      pairs: questions.pairs,
    })
    .from(questions)
    .where(eq(questions.quizId, quizId));

  const answerRows = await tx
    .select({ id: answers.id, questionId: answers.questionId, value: answers.value })
    .from(answers)
    .where(eq(answers.attemptId, attemptId));

  const score = scoreAnswers(quizQuestions, answerRows);

  const updated = await tx
    .update(attempts)
    .set({
      status: "submitted",
      score,
      submittedAt: new Date(),
      submitReason,
    })
    .where(and(eq(attempts.id, attemptId), ne(attempts.status, "submitted")))
    .returning({ id: attempts.id });

  if (updated.length === 0) {
    // Paralelna predaja je pobijedila; ne prepisuj njen rezultat.
    const [fresh] = await tx
      .select({ score: attempts.score })
      .from(attempts)
      .where(eq(attempts.id, attemptId))
      .limit(1);
    return fresh?.score ?? attempt.score;
  }

  // Upiši i bodove po odgovoru — matrica ih koristi za djelimično bodovanje.
  for (const answer of answerRows) {
    const question = quizQuestions.find((row) => row.id === answer.questionId);
    if (!question) continue;
    await tx
      .update(answers)
      .set({
        earnedPoints: earnedPoints(question, answer.value),
        isCorrect: isFullyCorrect(question, answer.value),
      })
      .where(eq(answers.id, answer.id));
  }

  return score;
}

export async function finalizeAttempt(
  attemptId: string,
  quizId: string,
  submitReason: SubmitReason = "student",
): Promise<number> {
  return db.transaction((tx) => finalizeAttemptTx(tx, attemptId, quizId, submitReason));
}

export function jsonError(message: string, status = 400): Response {
  return Response.json({ error: message }, { status });
}
