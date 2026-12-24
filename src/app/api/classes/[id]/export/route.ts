import { and, eq, inArray } from "drizzle-orm";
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
import { jsonError } from "@/lib/attempts";
import { getSession } from "@/lib/auth";
import { csvCell } from "@/lib/csv";
import { formatDate, percent } from "@/lib/format";
import { effectiveGrade, gradeFromPercent } from "@/lib/grade-scale";
import { isTextPending } from "@/lib/text-answer";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getSession();
  if (!user) return jsonError("Nisi prijavljen.", 401);

  const { id } = await params;

  const [cls] = await db
    .select({
      id: classes.id,
      name: classes.name,
      teacherId: classes.teacherId,
    })
    .from(classes)
    .where(eq(classes.id, id))
    .limit(1);

  if (!cls) return jsonError("Odjeljenje nije pronađeno.", 404);
  if (user.role !== "admin" && cls.teacherId !== user.id) {
    return jsonError("Nemaš pristup ovom odjeljenju.", 403);
  }

  const studentRows = await db
    .select({ id: students.id, name: students.name })
    .from(students)
    .where(and(eq(students.classId, cls.id), eq(students.active, true)))
    .orderBy(students.name);

  const sessionRows = await db
    .select({
      id: sessions.id,
      quizId: sessions.quizId,
      quizTitle: quizzes.title,
      date: sessions.startedAt,
      createdAt: sessions.createdAt,
    })
    .from(sessions)
    .innerJoin(quizzes, eq(sessions.quizId, quizzes.id))
    .where(and(eq(sessions.classId, cls.id), eq(sessions.status, "closed")))
    .orderBy(sessions.createdAt);

  const quizIds = [...new Set(sessionRows.map((session) => session.quizId))];
  const questionRows =
    quizIds.length > 0
      ? await db
          .select({ quizId: questions.quizId, points: questions.points })
          .from(questions)
          .where(inArray(questions.quizId, quizIds))
      : [];

  const maxByQuiz = new Map<string, number>();
  for (const question of questionRows) {
    maxByQuiz.set(
      question.quizId,
      (maxByQuiz.get(question.quizId) ?? 0) + question.points,
    );
  }

  const sessionIds = sessionRows.map((session) => session.id);
  const attemptRows =
    sessionIds.length > 0
      ? await db
          .select({
            id: attempts.id,
            sessionId: attempts.sessionId,
            studentId: attempts.studentId,
            status: attempts.status,
            score: attempts.score,
            gradeOverride: attempts.gradeOverride,
          })
          .from(attempts)
          .where(inArray(attempts.sessionId, sessionIds))
      : [];

  // Jedan upit za sve pisane odgovore predanih pokušaja.
  const textRows =
    sessionIds.length > 0
      ? await db
          .select({ attemptId: answers.attemptId, value: answers.value })
          .from(answers)
          .innerJoin(questions, eq(answers.questionId, questions.id))
          .innerJoin(attempts, eq(answers.attemptId, attempts.id))
          .where(
            and(
              inArray(attempts.sessionId, sessionIds),
              eq(attempts.status, "submitted"),
              eq(questions.type, "text"),
            ),
          )
      : [];
  const pendingByAttempt = new Map<string, number>();
  for (const row of textRows) {
    if (!isTextPending(row.value)) continue;
    pendingByAttempt.set(row.attemptId, (pendingByAttempt.get(row.attemptId) ?? 0) + 1);
  }
  // Dodatna kolona (i legenda u zaglavlju) postoji samo kad nešto čeka, a
  // kolone s brojevima ostaju čiste.
  const anyPending = pendingByAttempt.size > 0;

  const gradedSessions = sessionRows.filter((session) =>
    attemptRows.some((attempt) => attempt.sessionId === session.id),
  );

  const header = [
    "Učenik",
    ...gradedSessions.map(
      (session) =>
        `${session.quizTitle} (${formatDate(session.date ?? session.createdAt)})`,
    ),
    "Ukupno",
    "Maksimum",
    "Procenat",
    "Ocjena",
    ...(anyPending ? ["Čeka pregled (? = privremeno)"] : []),
  ];

  const lines = [header.map(csvCell).join(";")];

  for (const student of studentRows) {
    // Ukupno ide samo od predanih pokušaja: brojnik i nazivnik (Maksimum)
    // broje isključivo testove sa statusom „submitted“.
    let totalScore = 0;
    let submittedMax = 0;
    let hasOverride = false;
    let pending = 0;

    const sessionCells = gradedSessions.map((session) => {
      const attempt = attemptRows.find(
        (row) => row.sessionId === session.id && row.studentId === student.id,
      );
      if (!attempt || attempt.status !== "submitted") return "—";
      const max = maxByQuiz.get(session.quizId) ?? 0;
      totalScore += attempt.score;
      submittedMax += max;
      if (attempt.gradeOverride !== null) hasOverride = true;
      const grade = effectiveGrade(attempt.score, max, attempt.gradeOverride);
      const cellPending = pendingByAttempt.get(attempt.id) ?? 0;
      pending += cellPending;
      return `${attempt.score}/${max} (${grade}${attempt.gradeOverride !== null ? "*" : ""}${cellPending > 0 ? "?" : ""})`;
    });

    const pct = submittedMax > 0 ? percent(totalScore, submittedMax) : null;
    const percentStr = pct !== null ? `${pct}%` : "—";
    const grade =
      pct !== null
        ? `${gradeFromPercent(pct)}${hasOverride ? "*" : ""}${pending > 0 ? "?" : ""}`
        : "—";

    lines.push(
      [
        student.name,
        ...sessionCells,
        totalScore,
        submittedMax,
        percentStr,
        grade,
        ...(anyPending ? [pending] : []),
      ]
        .map(csvCell)
        .join(";"),
    );
  }

  const csv = `\uFEFF${lines.join("\r\n")}`;
  const fileName = `ocjene-${cls.name.replace(/[^a-zA-Z0-9]+/g, "-")}.csv`;

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
