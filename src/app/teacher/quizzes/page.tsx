import type { CSSProperties } from "react";
import { desc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { Copy, Pencil, Play, Plus, RotateCcw, Trash2 } from "lucide-react";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { classes, questions, quizzes, sessions } from "@/db/schema";
import { archiveQuizAction, duplicateQuizAction, restoreQuizAction } from "@/app/actions/quizzes";
import { startQuizSessionAction } from "@/app/actions/sessions";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { DurationOptions } from "@/components/DurationOptions";
import { EmptyState, PageHeader } from "@/components/ui";
import { DEFAULT_DURATION_SECONDS } from "@/lib/durations";
import { formatDate, questionWord } from "@/lib/format";
import { requireUser } from "@/lib/guard";

export const metadata = { title: "Kvizovi" };

async function archiveQuizWithGuard(id: string) {
  "use server";
  const result = await archiveQuizAction(id);
  if (!result.ok) {
    redirect(`/teacher/quizzes?error=${encodeURIComponent(result.error)}`);
  }
}

export default async function QuizzesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const user = await requireUser();
  const { error } = await searchParams;
  const errorMessage = typeof error === "string" ? error : null;

  const quizRows = await db
    .select({
      id: quizzes.id,
      teacherId: quizzes.teacherId,
      classId: quizzes.classId,
      title: quizzes.title,
      lesson: quizzes.lesson,
      archived: quizzes.archived,
      createdAt: quizzes.createdAt,
      updatedAt: quizzes.updatedAt,
      className: classes.name,
    })
    .from(quizzes)
    .leftJoin(classes, eq(quizzes.classId, classes.id))
    .where(
      user.role === "admin"
        ? undefined
        : eq(quizzes.teacherId, user.id),
    )
    .orderBy(desc(quizzes.updatedAt));

  const quizIds = quizRows.map((quiz) => quiz.id);

  const questionRows =
    quizIds.length > 0
      ? await db
          .select({ quizId: questions.quizId })
          .from(questions)
          .where(inArray(questions.quizId, quizIds))
      : [];

  const sessionRows =
    quizIds.length > 0
      ? await db
          .select({ quizId: sessions.quizId })
          .from(sessions)
          .where(inArray(sessions.quizId, quizIds))
      : [];

  const activeQuizzes = quizRows.filter((quiz) => !quiz.archived);
  const archivedQuizzes = quizRows.filter((quiz) => quiz.archived);

  function countFor(quizId: string, rows: { quizId: string }[]): number {
    return rows.filter((row) => row.quizId === quizId).length;
  }

  return (
    <>
      <PageHeader
        title="Kvizovi"
        description="Kviz pripada jednom razredu. Test otvaraš kodom ili QR-om."
        actions={
          <Link href="/teacher/quizzes/new" data-nav-link="true" className="btn btn-primary">
            <Plus className="h-4 w-4" />
            Novi kviz
          </Link>
        }
      />

      {errorMessage ? (
        <div className="mb-5 rounded-sm bg-pencil-wash px-4 py-2 text-sm text-pencil">
          {errorMessage}
        </div>
      ) : null}

      {activeQuizzes.length === 0 ? (
        <EmptyState
          title="Još nema kvizova"
          description="Napravi prvi kviz — pet pitanja je dovoljno za pet minuta."
        >
          <Link href="/teacher/quizzes/new" data-nav-link="true" className="btn btn-primary">
            <Plus className="h-4 w-4" />
            Napravi kviz
          </Link>
        </EmptyState>
      ) : (
        <ul className="stagger-list">
          {activeQuizzes.map((quiz, index) => {
            const questionCount = countFor(quiz.id, questionRows);
            const sessionCount = countFor(quiz.id, sessionRows);
            const used = sessionCount > 0;

            return (
              <li
                key={quiz.id}
                className="flex flex-col gap-3 border-b border-rule-soft py-4 last:border-0 sm:flex-row sm:items-center"
                style={{ "--row": Math.min(index, 7) } as CSSProperties}
              >
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-[0.95rem] font-semibold">{quiz.title}</h2>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {quiz.className ?? "Neraspoređen razred"} ·{" "}
                    {quiz.lesson || "bez naziva lekcije"} · {questionCount}{" "}
                    {questionWord(questionCount)} ·{" "}
                    {used ? `korišten ${sessionCount}× · ` : ""}
                    {formatDate(quiz.updatedAt)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {quiz.classId ? (
                    <form action={startQuizSessionAction} className="flex items-center gap-1.5">
                      <input type="hidden" name="quizId" value={quiz.id} />
                      <input type="hidden" name="classId" value={quiz.classId} />
                      <select
                        name="duration"
                        defaultValue={DEFAULT_DURATION_SECONDS}
                        aria-label={`Trajanje testa: ${quiz.title}`}
                        className="select !w-auto !py-1.5 text-xs"
                      >
                        <DurationOptions />
                      </select>
                      <input
                        type="hidden"
                        name="fallback"
                        value="/teacher/quizzes"
                      />
                      <button
                        type="submit"
                        className="btn btn-primary !py-1.5 text-xs"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Pokreni
                      </button>
                    </form>
                  ) : null}

                  {used ? (
                    <form action={duplicateQuizAction.bind(null, quiz.id)}>
                      <button type="submit" className="btn btn-secondary !py-1.5 text-xs">
                        <Copy className="h-3.5 w-3.5" />
                        Duplikuj
                      </button>
                    </form>
                  ) : (
                    <Link
                      href={`/teacher/quizzes/${quiz.id}`}
                      data-nav-link="true"
                      className="btn btn-secondary !py-1.5 text-xs"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      {quiz.classId ? "Uredi" : "Dodijeli razred"}
                    </Link>
                  )}

                  <ConfirmSubmit
                    action={archiveQuizWithGuard.bind(null, quiz.id)}
                    message={`Arhivirati kviz „${quiz.title}"? Neće se više prikazivati pri otvaranju testa.`}
                    className="btn btn-ghost !min-h-8 !p-1.5 text-muted hover:text-pencil"
                    title="Arhiviraj kviz"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </ConfirmSubmit>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {archivedQuizzes.length > 0 ? (
        <details className="mt-8">
          <summary className="cursor-pointer text-xs font-semibold text-muted">
            Arhivirani kvizovi ({archivedQuizzes.length})
          </summary>
          <ul className="mt-2 divide-y divide-rule-soft">
            {archivedQuizzes.map((quiz) => (
              <li
                key={quiz.id}
                className="flex items-center justify-between gap-3 py-3 text-sm"
              >
                <span className="min-w-0">
                  <span className="block truncate text-muted">{quiz.title}</span>
                </span>
                <form action={restoreQuizAction.bind(null, quiz.id)}>
                  <button
                    type="submit"
                    className="btn btn-ghost !py-1 text-xs text-forest"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Vrati
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}
