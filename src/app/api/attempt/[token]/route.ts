import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import {
  answers,
  attempts,
  classes,
  questions,
  quizzes,
  sessions,
  students,
} from "@/db/schema";
import { finalizeAttempt, jsonError } from "@/lib/attempts";
import { matchingColumns, matchingOrder, toDisplayedIndices } from "@/lib/matching-key";
import { countBlanks } from "@/lib/parse-questions";
import { readTextAnswer } from "@/lib/text-answer";

async function loadAttempt(token: string) {
  const [row] = await db
    .select({
      attemptId: attempts.id,
      attemptStatus: attempts.status,
      submitReason: attempts.submitReason,
      leaveCount: attempts.leaveCount,
      leftAt: attempts.leftAt,
      sessionId: sessions.id,
      sessionStatus: sessions.status,
      startedAt: sessions.startedAt,
      endsAt: sessions.endsAt,
      durationSeconds: sessions.durationSeconds,
      quizId: quizzes.id,
      quizTitle: quizzes.title,
      studentName: students.name,
      className: classes.name,
      code: sessions.code,
    })
    .from(attempts)
    .innerJoin(sessions, eq(attempts.sessionId, sessions.id))
    .innerJoin(quizzes, eq(sessions.quizId, quizzes.id))
    .innerJoin(students, eq(attempts.studentId, students.id))
    .innerJoin(classes, eq(sessions.classId, classes.id))
    .where(eq(attempts.token, token))
    .limit(1);

  return row ?? null;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const attempt = await loadAttempt(token);
  if (!attempt) return jsonError("Test nije pronađen.", 404);

  const meta = {
    quizTitle: attempt.quizTitle,
    studentName: attempt.studentName,
    className: attempt.className,
    code: attempt.code,
    submitReason: attempt.submitReason,
    leaveCount: attempt.leaveCount,
    leftAt: attempt.leftAt,
  };

  if (attempt.attemptStatus === "submitted") {
    return Response.json({ status: "submitted", ...meta });
  }

  if (attempt.sessionStatus === "closed") {
    // Otkazan prije pokretanja: nema predaje ni bodova.
    if (!attempt.startedAt) return Response.json({ status: "closed", ...meta });
    await finalizeAttempt(attempt.attemptId, attempt.quizId, "closed");
    return Response.json({
      status: "submitted",
      ...meta,
      submitReason: "closed",
    });
  }

  if (attempt.sessionStatus === "lobby") {
    return Response.json({ status: "lobby", ...meta });
  }

  if (attempt.endsAt && attempt.endsAt.getTime() + 10000 < Date.now()) {
    await finalizeAttempt(attempt.attemptId, attempt.quizId, "time");
    return Response.json({
      status: "submitted",
      reason: "time",
      ...meta,
      submitReason: "time",
    });
  }


  const questionRows = await db
    .select({
      id: questions.id,
      type: questions.type,
      prompt: questions.prompt,
      options: questions.options,
      pairs: questions.pairs,
      position: questions.position,
      points: questions.points,
    })
    .from(questions)
    .where(eq(questions.quizId, attempt.quizId))
    .orderBy(questions.position);

  const savedRows = await db
    .select({ questionId: answers.questionId, value: answers.value })
    .from(answers)
    .where(eq(answers.attemptId, attempt.attemptId));

  // `pairs` nikad ne ide učeniku: kod povezivanja dobija lijevu kolonu i
  // izmiješanu desnu, a sačuvani odgovor u prikazanim indeksima.
  const orders = new Map<string, number[]>();
  const textIds = new Set<string>();
  const studentQuestions = questionRows.map(({ pairs, ...row }) => {
    // Maksimum pitanja, izveden iz onoga što učenik i sam vidi (`correct` se
    // ovdje ne čita). Stari redovi nose 1 bod po dijelu.
    const parts =
      row.type === "matching"
        ? pairs.length
        : row.type === "cloze_multi"
          ? countBlanks(row.prompt)
          : row.type === "ordering"
            ? row.options.length
            : 1;
    const question = { ...row, points: parts > 0 && row.points % parts === 0 ? row.points : parts };
    if (question.type === "text") textIds.add(question.id);
    if (question.type !== "matching") return question;
    const order = matchingOrder(attempt.attemptId, question.id, pairs.length);
    orders.set(question.id, order);
    return { ...question, ...matchingColumns(order, pairs) };
  });
  const saved = savedRows.map((row) => {
    // Učenik dobija samo svoj tekst, bez bodova nastavnika.
    if (textIds.has(row.questionId)) {
      return { ...row, value: readTextAnswer(row.value)?.text ?? "" };
    }
    const order = orders.get(row.questionId);
    if (!order || !Array.isArray(row.value)) return row;
    return { ...row, value: toDisplayedIndices(order, row.value) };
  });

  return Response.json({
    status: "active",
    ...meta,
    endsAt: attempt.endsAt,
    serverNow: Date.now(),
    durationSeconds: attempt.durationSeconds,
    questions: studentQuestions,
    saved,
  });
}
