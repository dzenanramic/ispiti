import type { CSSProperties } from "react";
import { and, desc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  ArrowRight,
  CalendarClock,
  Plus,
  Trophy,
  UserMinus,
  UserPlus,
} from "lucide-react";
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
import { addStudentsAction, deactivateStudentAction, activateStudentAction } from "@/app/actions/classes";
import { createSessionAction } from "@/app/actions/sessions";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { DurationOptions } from "@/components/DurationOptions";
import { SubmitButton } from "@/components/SubmitButton";
import { EmptyState, PageHeader, StatusBadge } from "@/components/ui";
import { DEFAULT_DURATION_SECONDS } from "@/lib/durations";
import { formatDateTime, studentWord, testWord } from "@/lib/format";
import { requireUser } from "@/lib/guard";
import { isTextPending } from "@/lib/text-answer";

export const metadata = { title: "Odjeljenje" };

export default async function ClassPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const user = await requireUser();
  const { id } = await params;
  const { error } = await searchParams;
  const errorMessage = typeof error === "string" ? error : null;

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
    .select({ id: students.id, name: students.name, active: students.active })
    .from(students)
    .where(eq(students.classId, cls.id))
    .orderBy(students.name);

  const activeStudents = studentRows.filter((student) => student.active);
  const inactiveStudents = studentRows.filter((student) => !student.active);

  const quizRows = await db
    .select({ id: quizzes.id, title: quizzes.title, lesson: quizzes.lesson })
    .from(quizzes)
    .where(
      user.role === "admin"
        ? and(eq(quizzes.archived, false), eq(quizzes.classId, cls.id))
        : and(
            eq(quizzes.teacherId, user.id),
            eq(quizzes.archived, false),
            eq(quizzes.classId, cls.id),
          ),
    )
    .orderBy(desc(quizzes.updatedAt));

  const sessionRows = await db
    .select({
      id: sessions.id,
      status: sessions.status,
      code: sessions.code,
      createdAt: sessions.createdAt,
      startedAt: sessions.startedAt,
      quizTitle: quizzes.title,
      quizId: quizzes.id,
    })
    .from(sessions)
    .innerJoin(quizzes, eq(sessions.quizId, quizzes.id))
    .where(eq(sessions.classId, cls.id))
    .orderBy(desc(sessions.createdAt));

  const sessionIds = sessionRows.map((session) => session.id);
  const attemptRows =
    sessionIds.length > 0
      ? await db
          .select({
            sessionId: attempts.sessionId,
            status: attempts.status,
            score: attempts.score,
          })
          .from(attempts)
          .where(inArray(attempts.sessionId, sessionIds))
      : [];

  // Jedan upit za sve pisane odgovore predanih pokušaja.
  const textRows =
    sessionIds.length > 0
      ? await db
          .select({ sessionId: attempts.sessionId, value: answers.value })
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
  const pendingBySession = new Map<string, number>();
  for (const row of textRows) {
    if (!isTextPending(row.value)) continue;
    pendingBySession.set(row.sessionId, (pendingBySession.get(row.sessionId) ?? 0) + 1);
  }

  const openSession = sessionRows.find(
    (session) => session.status === "lobby" || session.status === "active",
  );

  return (
    <>
      <PageHeader
        meta={cls.schoolYear}
        title={cls.name}
        description={
          user.role === "admin"
            ? `Nastavnik: ${cls.teacherName}`
            : `${activeStudents.length} ${studentWord(activeStudents.length)} na spisku · ${sessionRows.length} ${testWord(sessionRows.length)}`
        }
        actions={
          <>
            <Link
              href={`/teacher/classes/${cls.id}/grades`}
              data-nav-link="true"
              className="btn btn-secondary"
            >
              <Trophy className="h-4 w-4" />
              Uspjeh
            </Link>
            <Link
              href={`/teacher/quizzes/new?classId=${cls.id}`}
              data-nav-link="true"
              className="btn btn-primary"
            >
              <Plus className="h-4 w-4" />
              Novi kviz
            </Link>
          </>
        }
      />

      {errorMessage ? (
        <div className="mb-5 rounded-sm bg-pencil-wash px-4 py-2 text-sm text-pencil">
          {errorMessage}
        </div>
      ) : null}

      <div className="mb-8 flex gap-1 border-b border-rule text-sm">
        <span className="border-b-2 border-forest px-3 py-2 font-semibold text-forest">
          Učenici i testovi
        </span>
        <Link
          href={`/teacher/classes/${cls.id}/grades`}
          data-nav-link="true"
          className="px-3 py-2 text-muted transition-colors ease-out hover:text-ink"
        >
          Uspjeh
        </Link>
      </div>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <section>
          <div className="mb-3">
            <h2 className="section-title">Spisak učenika</h2>
            <p className="mt-0.5 text-xs text-muted">
              {activeStudents.length} aktivnih
              {inactiveStudents.length > 0
                ? ` · ${inactiveStudents.length} neaktivnih`
                : ""}
            </p>
          </div>

          <div className="sm:max-h-[26rem] sm:overflow-y-auto">
            {activeStudents.length === 0 ? (
              <div className="py-3 text-sm text-muted">
                Spisak je prazan. Zalijepi imena ispod.
              </div>
            ) : (
              <ul className="stagger-list divide-y divide-rule-soft">
                {activeStudents.map((student, index) => (
                  <li
                    key={student.id}
                    className="flex items-center gap-3 py-2.5 text-sm"
                    style={{ "--row": Math.min(index, 7) } as CSSProperties}
                  >
                    <span className="w-5 text-right text-xs tabular-nums text-muted">
                      {index + 1}.
                    </span>
                    <span className="min-w-0 flex-1 truncate">{student.name}</span>
                    <ConfirmSubmit
                      action={deactivateStudentAction.bind(null, student.id)}
                      message={`Deaktivirati ${student.name}? Historija testova ostaje sačuvana.`}
                      className="btn btn-ghost !min-h-8 !p-1.5 text-muted hover:text-pencil"
                      title="Deaktiviraj učenika"
                    >
                      <UserMinus className="h-3.5 w-3.5" />
                    </ConfirmSubmit>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form
            action={addStudentsAction.bind(null, cls.id)}
            className="surface mt-4 p-4"
          >
            <label htmlFor="names" className="label">
              Dodaj učenike
            </label>
            <textarea
              id="names"
              name="names"
              rows={4}
              className="textarea text-sm"
              placeholder={"Amina Begić\nTarik Čengić\nLejla Dedić"}
            />
            <p className="mt-1.5 text-[0.72rem] text-muted">
              Jedno ime po liniji. Duplikati se preskaču.
            </p>
            <div className="mt-3 flex justify-end">
              <SubmitButton pendingLabel="Dodajem…">
                <UserPlus className="h-4 w-4" />
                Dodaj na spisak
              </SubmitButton>
            </div>
          </form>

          {inactiveStudents.length > 0 ? (
            <details className="mt-3 px-0 py-2">
              <summary className="cursor-pointer text-xs font-semibold text-muted">
                Neaktivni učenici ({inactiveStudents.length})
              </summary>
              <ul className="mt-2 space-y-1">
                {inactiveStudents.map((student) => (
                  <li
                    key={student.id}
                    className="flex items-center justify-between gap-2 text-xs text-muted"
                  >
                    <span className="truncate">{student.name}</span>
                    <form action={activateStudentAction.bind(null, student.id)}>
                      <button type="submit" className="font-semibold text-forest hover:underline">
                        Vrati
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>

        <section>
          <div className="mb-3">
            <h2 className="section-title">Testovi ovog odjeljenja</h2>
            <p className="mt-0.5 text-xs text-muted">
              Pet minuta po testu · bodovi se sabiraju u pregledu uspjeha.
            </p>
          </div>

          {openSession ? (
            <div className="rounded-sm bg-forest-wash p-4">
              <p className="text-[0.95rem] font-medium leading-snug">
                Test je već otvoren: {openSession.quizTitle}
              </p>
              <p className="mt-0.5 text-xs text-ink-soft">
                {openSession.status === "active"
                  ? "Tajmer je u toku."
                  : "Učenici mogu ulaziti sa kodom."}{" "}
                Kod{" "}
                <span className="font-data font-semibold text-ink">
                  {openSession.code}
                </span>
              </p>
              <Link
                href={`/teacher/sessions/${openSession.id}`}
                data-nav-link="true"
                className="btn btn-primary mt-3"
              >
                <ArrowRight className="h-4 w-4" />
                Nastavi test
              </Link>
            </div>
          ) : quizRows.length === 0 ? (
            <EmptyState
              title="Nema spremnih kvizova"
              description="Napravi kviz za ovaj razred, pa se vrati ovdje da pokreneš test."
            >
              <Link
                href={`/teacher/quizzes/new?classId=${cls.id}`}
                data-nav-link="true"
                className="btn btn-primary"
              >
                <Plus className="h-4 w-4" />
                Napravi kviz
              </Link>
            </EmptyState>
          ) : (
            <form
              action={createSessionAction}
              className="surface p-4"
            >
              <input type="hidden" name="classId" value={cls.id} />
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7.5rem]">
                <div>
                  <label htmlFor="quizId" className="label">
                    Kviz
                  </label>
                  <select id="quizId" name="quizId" required className="select">
                    {quizRows.map((quiz) => (
                      <option key={quiz.id} value={quiz.id}>
                        {quiz.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="duration" className="label">
                    Trajanje
                  </label>
                  <select
                    id="duration"
                    name="duration"
                    className="select"
                    defaultValue={DEFAULT_DURATION_SECONDS}
                  >
                    <DurationOptions />
                  </select>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-[0.72rem] text-muted">
                  Sesija se otvara odmah, a tajmer kreće kad pritisneš „Počni“.
                </p>
                <SubmitButton pendingLabel="Otvaram…">
                  <CalendarClock className="h-4 w-4" />
                  Otvori sesiju
                </SubmitButton>
              </div>
            </form>
          )}

          {sessionRows.length === 0 ? (
            <p className="mt-5 text-sm text-muted">Još nema održanih testova.</p>
          ) : (
            <ul className="mt-4 divide-y divide-rule-soft">
              {sessionRows.map((session) => {
                const sessionAttempts = attemptRows.filter(
                  (attempt) => attempt.sessionId === session.id,
                );
                const submitted = sessionAttempts.filter(
                  (attempt) => attempt.status === "submitted",
                );
                const average =
                  submitted.length > 0
                    ? submitted.reduce((total, attempt) => total + attempt.score, 0) /
                      submitted.length
                    : null;

                return (
                  <li key={session.id}>
                    <Link
                      href={`/teacher/sessions/${session.id}`}
                      data-nav-link="true"
                      className="flex items-center gap-3 py-3.5 transition-colors ease-out hover:bg-paper-deep"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {session.quizTitle}
                        </span>
                        <span className="mt-0.5 block text-xs text-muted">
                          {formatDateTime(session.startedAt ?? session.createdAt)} ·{" "}
                          {sessionAttempts.length}/{activeStudents.length} pristupilo ·{" "}
                          {submitted.length} predalo
                        </span>
                        {pendingBySession.has(session.id) ? (
                          <span className="block text-xs font-semibold text-ink-soft">
                            Čeka pregled: {pendingBySession.get(session.id)} (prosjek je privremen)
                          </span>
                        ) : null}
                      </span>
              <span className="text-right sm:block">
                        <span className="block text-sm font-semibold tabular-nums">
                          {average === null ? "—" : average.toFixed(1)}
                        </span>
                        <span className="block text-[0.7rem] text-muted">
                          prosjek
                        </span>
                      </span>
                      <StatusBadge status={session.status} />
                      <ArrowRight className="h-4 w-4 shrink-0 text-muted" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
