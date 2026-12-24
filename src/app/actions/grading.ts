"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { answers, attempts, questions, sessions } from "@/db/schema";
import { earnedPoints, isFullyCorrect, maxScore } from "@/lib/grading";
import { requireUser } from "@/lib/guard";
import { readTextAnswer } from "@/lib/text-answer";

const inputSchema = z.object({
  sessionId: z.string().uuid(),
  attemptId: z.string().uuid(),
  questionId: z.string().uuid(),
  points: z.number().int().min(0),
});

export type SetTextPointsResult =
  | { ok: true; score: number }
  | { ok: false; error: string };

/**
 * Nastavnik boduje napisan odgovor predatog pokušaja. Rezultat pokušaja se
 * mijenja samo za razliku (novi − stari bodovi pitanja), pa ručno upisan
 * rezultat ostaje sačuvan. Ručna ocjena (`gradeOverride`) se ne dira.
 */
export async function setTextPointsAction(input: {
  sessionId: string;
  attemptId: string;
  questionId: string;
  points: number;
}): Promise<SetTextPointsResult> {
  const user = await requireUser();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Bodovi moraju biti cijeli broj, najmanje 0." };
  }
  const { sessionId, attemptId, questionId, points } = parsed.data;

  const [session] = await db
    .select({
      teacherId: sessions.teacherId,
      classId: sessions.classId,
      quizId: sessions.quizId,
    })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  if (!session || (user.role !== "admin" && session.teacherId !== user.id)) {
    return { ok: false, error: "Nemaš pristup ovom testu." };
  }

  const result = await db.transaction(async (tx): Promise<SetTextPointsResult> => {
    // Zaključan red pokušaja: dvije izmjene bodova ne mogu pregaziti razliku.
    const [attempt] = await tx
      .select({ status: attempts.status, score: attempts.score })
      .from(attempts)
      .where(and(eq(attempts.id, attemptId), eq(attempts.sessionId, sessionId)))
      .limit(1)
      .for("update");

    if (!attempt) return { ok: false, error: "Pokušaj nije pronađen." };
    if (attempt.status !== "submitted") {
      return { ok: false, error: "Test još nije predan." };
    }

    const quizQuestions = await tx
      .select({
        id: questions.id,
        type: questions.type,
        correct: questions.correct,
        points: questions.points,
        pairs: questions.pairs,
      })
      .from(questions)
      .where(eq(questions.quizId, session.quizId));
    const question = quizQuestions.find((row) => row.id === questionId);

    if (!question) return { ok: false, error: "Pitanje nije pronađeno." };
    if (question.type !== "text") {
      return { ok: false, error: "Ručno se boduju samo napisani odgovori." };
    }
    if (points > question.points) {
      return { ok: false, error: `Najviše bodova za ovo pitanje: ${question.points}.` };
    }

    const [answer] = await tx
      .select({ id: answers.id, value: answers.value })
      .from(answers)
      .where(and(eq(answers.attemptId, attemptId), eq(answers.questionId, questionId)))
      .limit(1);
    const stored = readTextAnswer(answer?.value);

    if (!answer || !stored) return { ok: false, error: "Učenik nije odgovorio na ovo pitanje." };

    const value = { text: stored.text, points };
    const earned = earnedPoints(question, value);
    const delta = earned - earnedPoints(question, stored);
    const score = Math.max(0, Math.min(attempt.score + delta, maxScore(quizQuestions)));

    await tx
      .update(answers)
      .set({ value, earnedPoints: earned, isCorrect: isFullyCorrect(question, value) })
      .where(eq(answers.id, answer.id));
    await tx.update(attempts).set({ score }).where(eq(attempts.id, attemptId));

    return { ok: true, score };
  });

  if (result.ok) {
    revalidatePath(`/teacher/sessions/${sessionId}`);
    revalidatePath(`/teacher/sessions/${sessionId}/results`);
    revalidatePath(`/teacher/classes/${session.classId}`);
    revalidatePath(`/teacher/classes/${session.classId}/grades`);
  }
  return result;
}
