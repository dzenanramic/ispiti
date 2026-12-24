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
import { maxScore } from "@/lib/grading";
import { listClassDeviceBindings } from "@/lib/student-devices";
import { isTextPending } from "@/lib/text-answer";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getSession();
  if (!user) return jsonError("Nisi prijavljen.", 401);

  const { id } = await params;

  const [session] = await db
    .select({
      id: sessions.id,
      status: sessions.status,
      joinLocked: sessions.joinLocked,
      endsAt: sessions.endsAt,
      durationSeconds: sessions.durationSeconds,
      code: sessions.code,
      teacherId: sessions.teacherId,
      classId: sessions.classId,
      quizId: sessions.quizId,
      quizTitle: quizzes.title,
      className: classes.name,
    })
    .from(sessions)
    .innerJoin(quizzes, eq(sessions.quizId, quizzes.id))
    .innerJoin(classes, eq(sessions.classId, classes.id))
    .where(eq(sessions.id, id))
    .limit(1);

  if (!session) return jsonError("Test nije pronađen.", 404);
  if (user.role !== "admin" && session.teacherId !== user.id) {
    return jsonError("Nemaš pristup ovom testu.", 403);
  }

  // Neovisni upiti idu paralelno; odgovori zavise od ID-jeva pokušaja.
  const [questionRows, studentRows, attemptRows, bindingRows] = await Promise.all([
    db
      .select({
        id: questions.id,
        points: questions.points,
        type: questions.type,
        correct: questions.correct,
        pairs: questions.pairs,
      })
      .from(questions)
      .where(eq(questions.quizId, session.quizId)),
    db
      .select({ id: students.id, name: students.name })
      .from(students)
      .where(and(eq(students.classId, session.classId), eq(students.active, true)))
      .orderBy(students.name),
    db
      .select({
        id: attempts.id,
        studentId: attempts.studentId,
        status: attempts.status,
        score: attempts.score,
        joinedAt: attempts.joinedAt,
        submittedAt: attempts.submittedAt,
        leftAt: attempts.leftAt,
        leaveCount: attempts.leaveCount,
        submitReason: attempts.submitReason,
      })
      .from(attempts)
      .where(eq(attempts.sessionId, session.id)),
    listClassDeviceBindings(session.classId),
  ]);

  const maxPoints = maxScore(questionRows);

  const attemptIds = attemptRows.map((attempt) => attempt.id);
  const answerRows =
    attemptIds.length > 0
      ? await db
          .select({
            attemptId: answers.attemptId,
            questionId: answers.questionId,
            isCorrect: answers.isCorrect,
            earnedPoints: answers.earnedPoints,
            value: answers.value,
          })
          .from(answers)
          .where(inArray(answers.attemptId, attemptIds))
      : [];

  const textIds = new Set(
    questionRows.filter((question) => question.type === "text").map((question) => question.id),
  );
  const bindingByStudent = new Map(bindingRows.map((binding) => [binding.studentId, binding]));
  const attemptByStudent = new Map(attemptRows.map((attempt) => [attempt.studentId, attempt]));
  const answersByAttempt = new Map<string, typeof answerRows>();
  for (const answer of answerRows) {
    const list = answersByAttempt.get(answer.attemptId) ?? [];
    list.push(answer);
    answersByAttempt.set(answer.attemptId, list);
  }

  const body = {
    session: {
      id: session.id,
      status: session.status,
      endsAt: session.endsAt,
      durationSeconds: session.durationSeconds,
      code: session.code,
      joinLocked: session.joinLocked,
      quizTitle: session.quizTitle,
      className: session.className,
      serverNow: Date.now(),
      maxPoints,
      questionCount: questionRows.length,
      totalStudents: studentRows.length,
    },
    students: studentRows.map((student) => {
      const attempt = attemptByStudent.get(student.id);
      const binding = bindingByStudent.get(student.id);
      const device = {
        deviceBound: Boolean(binding),
        deviceIp: binding?.lastIpAddress ?? null,
      };
      if (!attempt) {
        return { id: student.id, name: student.name, ...device, attempt: null };
      }
      const attemptAnswers = answersByAttempt.get(attempt.id) ?? [];
      const liveScore =
        attempt.status === "submitted"
          ? attempt.score
          : attemptAnswers.reduce((total, answer) => total + answer.earnedPoints, 0);

      return {
        id: student.id,
        name: student.name,
        ...device,
        attempt: {
          id: attempt.id,
          status: attempt.status,
          score: liveScore,
          answered: attemptAnswers.length,
          // Napisani odgovori koje nastavnik tek treba pregledati.
          pendingText:
            attempt.status === "submitted"
              ? attemptAnswers.filter(
                  (answer) => textIds.has(answer.questionId) && isTextPending(answer.value),
                ).length
              : 0,
          joinedAt: attempt.joinedAt,
          submittedAt: attempt.submittedAt,
          leftAt: attempt.leftAt,
          leaveCount: attempt.leaveCount,
          submitReason: attempt.submitReason,
        },
      };
    }),
  };

  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
