import { and, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Download, Percent } from "lucide-react";
import { db } from "@/db";
import {
  answers,
  attempts,
  classes,
  questions,
  quizzes,
  sessions,
  students,
  teachers,
} from "@/db/schema";
import { Banner, EmptyState, PageHeader, StatRow } from "@/components/ui";
import { formatDate, percent, pointWord, studentWord, testWord } from "@/lib/format";
import { requireUser } from "@/lib/guard";
import { GRADE_SCALE_LABEL, effectiveGrade, gradeFromPercent } from "@/lib/grade-scale";
import { isTextPending } from "@/lib/text-answer";

export const metadata = { title: "Uspjeh" };

// Jedan ton za uspjeh (bor); crvena olovka samo obilježava ispod 50%.
function successTextTone(pct: number): string {
  return pct < 50 ? "text-pencil" : "text-forest-deep";
}

export default async function SuccessPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireUser();
  const { id } = await params;

  const [cls] = await db
    .select({
      id: classes.id,
      name: classes.name,
      schoolYear: classes.schoolYear,
      teacherId: classes.teacherId,
      teacherName: teachers.name,
    })
    .from(classes)
    .innerJoin(teachers, eq(classes.teacherId, teachers.id))
    .where(eq(classes.id, id))
    .limit(1);

  if (!cls) notFound();
  if (user.role !== "admin" && cls.teacherId !== user.id) {
    redirect("/teacher/classes");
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
      status: sessions.status,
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

  // Test koji nije imao nijedan pokušaj ne ulazi u tabelu — inače greškom
  // otvoren i zatvoren test podiže maksimum svima.
  const gradedSessions = sessionRows.filter((session) =>
    attemptRows.some((attempt) => attempt.sessionId === session.id),
  );

  const totalMax = gradedSessions.reduce(
    (total, session) => total + (maxByQuiz.get(session.quizId) ?? 0),
    0,
  );

  const rows = studentRows.map((student) => {
    let totalScore = 0;
    // Nazivnik je zbir maksimuma SAMO testova koje je učenik predao —
    // odsutan/nepredan test ne ulazi ni u brojnik ni u nazivnik.
    let submittedMax = 0;
    let graded = 0;
    let hasOverride = false;
    let pending = 0;

    const cells = gradedSessions.map((session) => {
      const attempt = attemptRows.find(
        (row) => row.sessionId === session.id && row.studentId === student.id,
      );
      const max = maxByQuiz.get(session.quizId) ?? 0;

      if (!attempt) return { session, attempt: null, max };
      if (attempt.status !== "submitted") {
        // Bez predaje nema skora ni ocjene u ćeliji — samo „—“.
        return { session, attempt, max };
      }

      totalScore += attempt.score;
      submittedMax += max;
      graded += 1;
      if (attempt.gradeOverride !== null) hasOverride = true;
      pending += pendingByAttempt.get(attempt.id) ?? 0;
      return { session, attempt, max };
    });

    const pct =
      graded > 0 && submittedMax > 0 ? percent(totalScore, submittedMax) : null;
    return { student, cells, totalScore, submittedMax, graded, hasOverride, pending, pct };
  });

  const withResults = rows.filter((row) => row.graded > 0);
  const classAverage =
    withResults.length > 0
      ? Math.round(
          withResults.reduce((total, row) => total + (row.pct ?? 0), 0) /
            withResults.length,
        )
      : null;
  const pendingTotal = rows.reduce((total, row) => total + row.pending, 0);
  return (
    <>
      <PageHeader
        meta={cls.schoolYear}
        title={cls.name}
        description="Uspjeh učenika po završenim testovima — bodovi, procenat i ocjena (automatski iz procenta, ručno promjenjiva na rezultatima testa)."
        actions={
          <a href={`/api/classes/${cls.id}/export`} className="btn btn-secondary">
            <Download className="h-4 w-4" />
            Izvezi CSV
          </a>
        }
      />

      {studentRows.length > 0 && gradedSessions.length > 0 ? (
        <div className="mb-6">
          <Banner tone="info">
            <p className="text-xs leading-relaxed">
              <span className="font-semibold">Ključ:</span> crveno = ispod 50%.
              „—“ znači da učenik nije pristupio ili nije predao test i ne ulazi
              u ukupni procenat. Ukupni procenat i ocjena računaju se samo iz
              predanih testova. * pored ukupne ocjene znači da red sadrži ručno
              promijenjenu ocjenu po testu — ručne ispravke ne ulaze u ukupnu
              ocjenu.
              {pendingTotal > 0
                ? " ? pored ocjene znači da pisani odgovori čekaju pregled, pa su bodovi, procenat i ocjena privremeni."
                : null}
            </p>
          </Banner>
        </div>
      ) : null}

      <div className="mb-6 flex gap-1 border-b border-rule text-sm">
        <Link
          href={`/teacher/classes/${cls.id}`}
          data-nav-link="true"
          className="px-3 py-2 text-muted transition-colors hover:text-ink"
        >
          Učenici i testovi
        </Link>
        <span className="border-b-2 border-forest px-3 py-2 font-semibold text-forest">
          Uspjeh
        </span>
      </div>

      <StatRow
        items={[
          {
            label: "Testova",
            value: gradedSessions.length,
            hint: `${totalMax} ${pointWord(totalMax)}`,
          },
          {
            label: "Učenika",
            value: studentRows.length,
            hint: `sa rezultatom ${withResults.length}`,
          },
          {
            label: "Prosjek odjeljenja",
            value: classAverage === null ? "—" : `${classAverage}%`,
            hint: pendingTotal > 0 ? `privremeno, čeka pregled: ${pendingTotal}` : undefined,
          },
        ]}
      />

      <div className="mt-8">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="section-title">Uspjeh po testovima</h2>
            <p className="text-xs text-muted">
              {gradedSessions.length} {testWord(gradedSessions.length)} ·{" "}
              {studentRows.length} {studentWord(studentRows.length)}
            </p>
          </div>
        </div>

        {studentRows.length === 0 ? (
          <div className="py-3">
            <EmptyState
              title="Nema učenika na spisku"
              description="Dodaj učenike na stranici odjeljenja, pa se vrati ovdje."
            />
          </div>
        ) : gradedSessions.length === 0 ? (
          <div className="py-3">
            <EmptyState
              title="Još nema završenih testova"
              description="Kada učenici riješe bar jedan test, ovdje se pojavi njihov uspjeh."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] border-collapse text-sm">
              <thead>
                <tr className="border-b border-rule text-left text-[0.7rem] text-muted">
                  <th className="sticky left-0 z-10 bg-paper py-2.5 pl-4 pr-4 font-semibold">
                    Učenik
                  </th>
                  {gradedSessions.map((session) => (
                    <th key={session.id} className="px-3 py-2.5 text-center font-semibold">
                      <span className="block max-w-[8rem] truncate normal-case tracking-normal text-ink">
                        {session.quizTitle}
                      </span>
                      <span className="block font-medium normal-case tracking-normal text-muted">
                        {formatDate(session.date ?? session.createdAt)}
                      </span>
                    </th>
                  ))}
                  <th className="px-3 py-2.5 text-center font-semibold">Ocjena</th>
                  <th className="px-3 py-2.5 text-center font-semibold">Ukupno</th>
                  <th className="px-3 py-2.5 font-semibold">Uspjeh</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ student, cells, totalScore, submittedMax, graded, hasOverride, pending, pct }) => (
                  <tr key={student.id} className="border-b border-rule last:border-0">
                    <td className="sticky left-0 z-10 bg-paper px-4 py-3 font-medium">
                      <span className="block max-w-[13rem] truncate">
                        {student.name}
                      </span>
                      {pending > 0 ? (
                        <span className="block text-[10px] font-normal text-ink-soft">
                          čeka pregled: {pending}
                        </span>
                      ) : null}
                    </td>

                    {cells.map(({ session, attempt, max }) => {
                      if (!attempt || attempt.status !== "submitted") {
                        const label = attempt
                          ? "Nije predao test"
                          : "Nije pristupio testu";
                        return (
                          <td
                            key={session.id}
                            className="px-3 py-3 text-center text-muted"
                            aria-label={label}
                            title={label}
                          >
                            —
                          </td>
                        );
                      }

                      const cellPct = percent(attempt.score, max);
                      const cellPending = pendingByAttempt.get(attempt.id) ?? 0;
                      return (
                        <td key={session.id} className="px-3 py-3 text-center">
                          <span className={`font-semibold ${successTextTone(cellPct)}`}>
                            {attempt.score}
                          </span>
                          <span className="text-xs text-muted">/{max}</span>
                          <span className="block text-[11px] font-bold text-forest-deep" title={attempt.gradeOverride !== null ? "Ručno promijenjena ocjena" : "Automatska ocjena iz procenta"}>
                            ocjena {effectiveGrade(attempt.score, max, attempt.gradeOverride)}{attempt.gradeOverride !== null ? "*" : ""}{cellPending > 0 ? "?" : ""}
                          </span>
                          {cellPending > 0 ? (
                            <a
                              href={`/teacher/sessions/${session.id}/results#pregled`}
                              className="block text-[10px] font-normal text-ink-soft underline"
                            >
                              čeka pregled: {cellPending}
                            </a>
                          ) : null}
                        </td>
                      );
                    })}

                    <td
                      className="px-3 py-3 text-center font-bold text-forest-deep tabular-nums"
                      aria-label={
                        pct === null
                          ? "Nema predanih testova"
                          : hasOverride
                            ? `Ukupna ocjena ${gradeFromPercent(pct)}, iz procenta predanih testova; red sadrži ručno promijenjenu ocjenu po testu`
                            : undefined
                      }
                      title={
                        hasOverride && pct !== null
                          ? "Ukupna ocjena iz procenta predanih testova; ručna ocjena po testu ne ulazi u ukupnu ocjenu"
                          : undefined
                      }
                    >
                      {pct === null ? "—" : `${gradeFromPercent(pct)}${hasOverride ? "*" : ""}${pending > 0 ? "?" : ""}`}
                    </td>
                    <td
                      className="px-3 py-3 text-center font-semibold tabular-nums"
                      aria-label={graded === 0 ? "Nema predanih testova" : undefined}
                    >
                      {graded === 0 ? (
                        "—"
                      ) : (
                        <>
                          {totalScore}
                          <span className="text-xs font-normal text-muted">
                            /{submittedMax}
                          </span>
                        </>
                      )}
                    </td>

                    <td className="px-3 py-3">
                      {pct === null ? (
                        <span className="text-xs text-muted">—</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className="h-px w-24 bg-rule">
                            <div
                              className={pct < 50 ? "h-px bg-pencil" : "h-px bg-forest"}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span
                            className={`w-9 text-right font-data text-xs ${pct < 50 ? "text-pencil" : "text-ink-soft"}`}
                          >
                            {pct}%
                          </span>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="mt-4 flex items-start gap-1.5 text-xs leading-relaxed text-muted">
        <Percent className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Ukupni procenat i ukupna ocjena računaju se samo iz testova koje je
        učenik predao; odsutni i nepredani testovi („—“) ne ulaze ni u brojnik
        ni u nazivnik. Ocjena u koloni testa je automatska iz procenta (
        {GRADE_SCALE_LABEL}), a na rezultatima testa možeš je ručno promijeniti.
        Zvjezdica (*) pored ukupne ocjene znači da red sadrži ručno promijenjenu
        ocjenu po testu; ručne ispravke po testu ne ulaze u ukupnu ocjenu, koja
        se računa iz ukupnog procenta predanih testova.
      </p>
    </>
  );
}
