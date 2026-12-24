import { eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Check, Download, X } from "lucide-react";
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
import { GradeSelect } from "@/components/GradeSelect";
import { PrintButton } from "@/components/PrintButton";
import { TextGrading } from "@/components/TextGrading";
import { GRADE_SCALE_LABEL, effectiveGrade, autoGrade } from "@/lib/grade-scale";
import { Banner, PageHeader, StatRow } from "@/components/ui";
import { formatDateTime, percent, pointWord } from "@/lib/format";
import { requireUser } from "@/lib/guard";
import { optionLetter } from "@/lib/quiz-limits";
import { isTextPending, readTextAnswer } from "@/lib/text-answer";
import type { QuestionPair } from "@/lib/types";

export const dynamic = "force-dynamic";

export const metadata = { title: "Rezultati" };

function answerLabel(
  question: {
    type: string;
    options: string[];
    pairs?: QuestionPair[];
    correct?: unknown;
  },
  value: unknown,
): string {
  if (value === null || value === undefined) return "—";
  if (question.type === "tf") return value === true ? "T" : "N";
  // Oznaka pisanog odgovora zavisi od bodova, pa se slaže u samoj ćeliji.
  if (question.type === "text") return "–";
  if (question.type === "ordering") {
    if (!Array.isArray(value)) return "—";
    const key = Array.isArray(question.correct) ? question.correct : [];
    const placed = key.filter((option, index) => value[index] === option).length;
    return `${placed}/${key.length}`;
  }
  if (question.type === "matching") {
    if (!Array.isArray(value)) return "—";
    const pairs = question.pairs ?? [];
    const correct = pairs.filter((_, index) => value[index] === index).length;
    return `${correct}/${pairs.length}`;
  }
  if (question.type === "cloze_multi") {
    if (!Array.isArray(value)) return "—";
    const filled = value.filter((index) => Number(index) >= 0).length;
    return `${filled}/${value.length}`;
  }
  const index = Number(value);
  return question.options[index] === undefined ? "?" : optionLetter(index);
}

/** Kod povezivanja ključ je implicitan u parovima: lijevi `i` ide uz desni `i`. */
function correctValue(question: {
  type: string;
  correct: unknown;
  pairs: QuestionPair[];
}): unknown {
  if (question.type !== "matching") return question.correct;
  return question.pairs.map((_, index) => index);
}

function answerTitle(
  question: {
    type: string;
    options: string[];
    pairs?: QuestionPair[];
    correct?: unknown;
  },
  value: unknown,
): string {
  if (value === null || value === undefined) return "Bez odgovora";
  if (question.type === "text") {
    const written =
      typeof value === "string" ? value : (readTextAnswer(value)?.text ?? "");
    return written.trim() === "" ? "Bez odgovora" : written;
  }
  if (question.type === "ordering") {
    if (!Array.isArray(value)) return "Bez odgovora";
    const key = Array.isArray(question.correct) ? question.correct : [];
    return value
      .map((option, index) => {
        const item = question.options[Number(option)] ?? "prazno";
        const mark = key[index] === option ? "✓" : "✗";
        return `${index + 1}. ${mark} ${item}`;
      })
      .join("  ·  ");
  }
  if (question.type === "tf") return value === true ? "Tačno" : "Netačno";
  if (question.type === "matching") {
    if (!Array.isArray(value)) return "Bez odgovora";
    return (question.pairs ?? [])
      .map((pair, index) => {
        const chosen = value[index];
        const picked =
          typeof chosen === "number" && chosen >= 0
            ? question.pairs?.[chosen]?.right ?? "—"
            : "—";
        const mark = chosen === index ? "✓" : "✗";
        return `${index + 1}. ${mark} ${pair.left} → ${picked}`;
      })
      .join("  ·  ");
  }
  if (question.type === "cloze_multi") {
    if (!Array.isArray(value)) return "Bez odgovora";
    return value
      .map((index, blankIndex) => {
        const word = question.options[Number(index)] ?? "—";
        return `${blankIndex + 1}. ${word}`;
      })
      .join("  ·  ");
  }
  const index = Number(value);
  return question.options[index] ?? "";
}

export default async function ResultsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireUser();
  const { id } = await params;

  const [session] = await db
    .select({
      id: sessions.id,
      status: sessions.status,
      teacherId: sessions.teacherId,
      classId: sessions.classId,
      quizId: sessions.quizId,
      quizTitle: quizzes.title,
      className: classes.name,
      startedAt: sessions.startedAt,
      createdAt: sessions.createdAt,
      closedAt: sessions.closedAt,
    })
    .from(sessions)
    .innerJoin(quizzes, eq(sessions.quizId, quizzes.id))
    .innerJoin(classes, eq(sessions.classId, classes.id))
    .where(eq(sessions.id, id))
    .limit(1);

  if (!session) notFound();
  if (user.role !== "admin" && session.teacherId !== user.id) {
    redirect("/teacher");
  }

  const questionRows = await db
    .select({
      id: questions.id,
      position: questions.position,
      type: questions.type,
      prompt: questions.prompt,
      options: questions.options,
      correct: questions.correct,
      points: questions.points,
      pairs: questions.pairs,
    })
    .from(questions)
    .where(eq(questions.quizId, session.quizId))
    .orderBy(questions.position);

  const studentRows = await db
    .select({ id: students.id, name: students.name, active: students.active })
    .from(students)
    .where(eq(students.classId, session.classId))
    .orderBy(students.name);

  const attemptRows = await db
    .select({
      id: attempts.id,
      studentId: attempts.studentId,
      status: attempts.status,
      score: attempts.score,
      gradeOverride: attempts.gradeOverride,
      submittedAt: attempts.submittedAt,
      leftAt: attempts.leftAt,
      leaveCount: attempts.leaveCount,
      submitReason: attempts.submitReason,
    })
    .from(attempts)
    .where(eq(attempts.sessionId, session.id));

  // U prikazu ostaju i neaktivni učenici s pokušajem u sesiji (označeni
  // kao neaktivni) — inače „predalo od ukupno“ pokaže X > Y. Aktivni bez
  // pokušaja i dalje ulaze, neaktivni bez pokušaja ne.
  const studentIdsWithAttempts = new Set(
    attemptRows.map((attempt) => attempt.studentId),
  );
  const displayedStudents = studentRows.filter(
    (student) => student.active || studentIdsWithAttempts.has(student.id),
  );

  const attemptIds = attemptRows.map((attempt) => attempt.id);
  const answerRows =
    attemptIds.length > 0
      ? await db
          .select({
            attemptId: answers.attemptId,
            questionId: answers.questionId,
            value: answers.value,
            isCorrect: answers.isCorrect,
            earnedPoints: answers.earnedPoints,
          })
          .from(answers)
          .where(inArray(answers.attemptId, attemptIds))
      : [];

  const maxPoints = questionRows.reduce((total, question) => total + question.points, 0);
  const submitted = attemptRows.filter((attempt) => attempt.status === "submitted");
  const average =
    submitted.length > 0
      ? submitted.reduce((total, attempt) => total + attempt.score, 0) / submitted.length
      : 0;

  // Pisani odgovori se pregledaju i broje samo za predane pokušaje.
  const textQuestions = questionRows.filter((question) => question.type === "text");
  const textQuestionIds = new Set(textQuestions.map((question) => question.id));
  const submittedIds = new Set(submitted.map((attempt) => attempt.id));
  const pendingByAttempt = new Map<string, number>();
  for (const row of answerRows) {
    if (!textQuestionIds.has(row.questionId)) continue;
    if (!submittedIds.has(row.attemptId) || !isTextPending(row.value)) continue;
    pendingByAttempt.set(row.attemptId, (pendingByAttempt.get(row.attemptId) ?? 0) + 1);
  }
  const pendingTotal = [...pendingByAttempt.values()].reduce((a, b) => a + b, 0);

  const gradingGroups = textQuestions.map((question) => ({
    questionId: question.id,
    number: questionRows.indexOf(question) + 1,
    prompt: question.prompt,
    model: typeof question.correct === "string" ? question.correct : "",
    max: question.points,
    answers: displayedStudents.flatMap((student) => {
      const attempt = submitted.find((row) => row.studentId === student.id);
      if (!attempt) return [];
      const row = answerRows.find(
        (item) => item.attemptId === attempt.id && item.questionId === question.id,
      );
      const written = readTextAnswer(row?.value);
      if (!written || written.text.trim() === "") return [];
      return [
        {
          attemptId: attempt.id,
          studentName: student.name,
          text: written.text,
          points: written.points,
        },
      ];
    }),
  }));

  return (
    <>
      <Link
        href={`/teacher/sessions/${session.id}`}
        data-nav-link="true"
        className="mb-4 inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink no-print"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Nazad na test
      </Link>

      <PageHeader
        meta={`${session.className} · ${formatDateTime(session.startedAt ?? session.createdAt)}`}
        title={`Rezultati · ${session.quizTitle}`}
        description={`${submitted.length} od ${displayedStudents.length} učenika je predalo · maksimum ${maxPoints} ${pointWord(maxPoints)}`}
        actions={
          <>
            <PrintButton />
            <a
              href={`/api/classes/${session.classId}/export`}
              className="btn btn-secondary no-print"
            >
              <Download className="h-4 w-4" />
              CSV
            </a>
            <Link
              href={`/teacher/classes/${session.classId}/grades`}
              data-nav-link="true"
              className="btn btn-primary no-print"
            >
              Uspjeh
            </Link>
          </>
        }
      />

      {session.status !== "closed" ? (
        <div className="mb-5 no-print">
          <Banner tone="warning">
            Test još nije završen. Rezultati se mogu mijenjati dok učenici predaju.
          </Banner>
        </div>
      ) : null}

      <StatRow
        items={[
          { label: "Predalo", value: `${submitted.length}/${displayedStudents.length}` },
          {
            label: "Prosjek",
            value: `${average.toFixed(1)}/${maxPoints}`,
            hint: pendingTotal > 0 ? `privremeno, čeka pregled: ${pendingTotal}` : undefined,
          },
          { label: "Prosjek %", value: `${percent(average, maxPoints)}%` },
        ]}
      />

      {textQuestions.length > 0 ? (
        <TextGrading sessionId={session.id} groups={gradingGroups} />
      ) : null}

      <div className="mt-8">
        <div className="mb-4">
          <h2 className="section-title">Matrica odgovora</h2>
          <p className="mt-1 text-xs text-muted">
            Zeleno = svi bodovi za pitanje, crveno = netačno ili djelimično
            tačno. Klikni ili tapni oznaku za pun odgovor i bodove.
            {textQuestions.length > 0
              ? " Siva oznaka „?“ je pisani odgovor koji čeka pregled; do tada su bodovi i ocjena privremeni, a ocjena nosi znak „?“."
              : null}
          </p>
          <p className="mt-1 text-xs text-muted">
            Ocjena se predlaže automatski iz procenta ({GRADE_SCALE_LABEL}). Izbor pored ocjene je mijenja ručno; „Auto“ vraća prijedlog iz procenta. Zvjezdica (*) označava ručno promijenjenu ocjenu.
          </p>
          <p className="mt-1 text-xs text-muted">
            „Napustio test” znači da je učenik sakrio stranicu tokom rada. Ako
            se vratio, test se predaje po povratku.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] border-collapse text-sm">
            <thead>
              <tr className="border-b border-rule text-left text-[0.7rem] text-muted">
                <th className="sticky left-0 z-10 bg-paper py-2.5 pl-4 pr-4 text-left font-semibold">
                  Učenik
                </th>
                {questionRows.map((question, index) => (
                  <th
                    key={question.id}
                    className="px-2 py-2.5 text-center font-semibold"
                    title={question.prompt}
                  >
                    P{index + 1}
                  </th>
                ))}
                <th className="px-3 py-2.5 text-center font-semibold">Bodovi</th>
                <th className="px-3 py-2.5 text-center font-semibold">%</th>
                <th className="px-3 py-2.5 text-center font-semibold">Ocjena</th>
              </tr>
            </thead>
            <tbody>
              {displayedStudents.map((student) => {
                const attempt = attemptRows.find(
                  (row) => row.studentId === student.id,
                );
                const studentAnswers = attempt
                  ? answerRows.filter((row) => row.attemptId === attempt.id)
                  : [];

                return (
                  <tr key={student.id} className="border-b border-rule last:border-0">
                    <td className="sticky left-0 z-10 bg-paper px-4 py-2.5 font-medium">
                      <span className="block max-w-[13rem] truncate">
                        {student.name}
                      </span>
                      {!student.active ? (
                        <span className="block text-[10px] font-normal text-muted">
                          neaktivan
                        </span>
                      ) : null}
                      {!attempt ? (
                        <span className="text-[10px] font-normal text-muted">nije pristupio</span>
                      ) : attempt.status !== "submitted" ? (
                        <span className="text-[10px] font-normal text-ink-soft">u toku</span>
                      ) : studentAnswers.length === 0 && attempt.score > 0 ? (
                        <span className="text-[10px] font-normal text-muted">ručno upisano</span>
                      ) : null}
                      {attempt && pendingByAttempt.has(attempt.id) ? (
                        <span className="block text-[10px] font-semibold text-ink-soft">
                          čeka pregled: {pendingByAttempt.get(attempt.id)}
                        </span>
                      ) : null}
                      {attempt && attempt.leaveCount > 0 ? (
                        <span
                          className="block text-[10px] font-normal text-pencil"
                          title={
                            attempt.leftAt
                              ? `Zadnji put ${formatDateTime(attempt.leftAt)}`
                              : undefined
                          }
                        >
                          {attempt.submitReason === "left"
                            ? "predao po povratku"
                            : "napustio test"}{" "}
                          ×{attempt.leaveCount}
                        </span>
                      ) : null}
                    </td>

                    {questionRows.map((question, questionIndex) => {
                      const answer = studentAnswers.find(
                        (row) => row.questionId === question.id,
                      );

                      if (!answer) {
                        return (
                          <td
                            key={question.id}
                            className="px-2 py-2.5 text-center text-xs text-muted"
                          >
                            —
                          </td>
                        );
                      }

                      const isText = question.type === "text";
                      const written = isText ? readTextAnswer(answer.value) : null;
                      const unfinished = isText && attempt?.status !== "submitted";
                      const waiting = isText && (unfinished || isTextPending(answer.value));
                      const fullMarks = isText
                        ? answer.earnedPoints >= question.points
                        : answer.isCorrect;
                      const label = waiting
                        ? unfinished
                          ? "…"
                          : "?"
                        : isText
                          ? `${answer.earnedPoints}/${question.points}`
                          : answerLabel(question, answer.value);
                      const state = waiting
                        ? unfinished
                          ? "test još nije predan"
                          : "čeka pregled"
                        : `${fullMarks ? "tačno" : answer.earnedPoints > 0 ? "djelimično tačno" : "netačno"}, ${answer.earnedPoints} od ${question.points} bodova`;
                      const model =
                        isText && typeof question.correct === "string"
                          ? question.correct
                          : "";

                      return (
                        <td
                          key={question.id}
                          className="px-1.5 py-2 text-center align-top"
                        >
                          <details>
                            <summary
                              aria-label={`Pitanje ${questionIndex + 1}, ${state}. Klikni ili tapni za pun odgovor.`}
                              className={
                                (waiting
                                  ? "inline-flex h-7 min-w-7 items-center justify-center rounded-xs bg-ink-wash px-1.5 text-xs font-semibold text-ink-soft"
                                  : fullMarks
                                    ? "inline-flex h-7 min-w-7 items-center justify-center rounded-xs bg-forest-wash px-1.5 text-xs font-semibold text-forest-deep"
                                    : "inline-flex h-7 min-w-7 items-center justify-center rounded-xs bg-pencil-wash px-1.5 text-xs font-semibold text-pencil") +
                                " cursor-pointer select-none [&::-webkit-details-marker]:hidden"
                              }
                            >
                              {label}
                            </summary>
                            <div className="mx-auto mt-1.5 w-52 max-w-[13rem] rounded-xs border border-rule bg-paper p-2 text-left text-xs leading-relaxed break-words">
                              {isText ? (
                                <>
                                  <p className="font-semibold text-ink">Odgovor učenika:</p>
                                  <p className="whitespace-pre-wrap break-words" dir="auto">
                                    {answerTitle(question, written)}
                                  </p>
                                  {model.trim() !== "" ? (
                                    <>
                                      <p className="mt-1 font-semibold text-ink">
                                        Uzorni odgovor:
                                      </p>
                                      <p className="whitespace-pre-wrap break-words" dir="auto">
                                        {model}
                                      </p>
                                    </>
                                  ) : null}
                                  <p className="mt-1 text-muted">
                                    {waiting
                                      ? unfinished
                                        ? "Test još nije predan"
                                        : "Čeka pregled"
                                      : `${answer.earnedPoints} od ${question.points} bodova`}
                                  </p>
                                </>
                              ) : (
                                <>
                                  <p>
                                    <span className="font-semibold text-ink">
                                      Tvoj odgovor:
                                    </span>{" "}
                                    {answerTitle(question, answer.value)}
                                  </p>
                                  <p className="mt-1">
                                    <span className="font-semibold text-ink">
                                      Tačan odgovor:
                                    </span>{" "}
                                    {answerTitle(question, correctValue(question))}
                                  </p>
                                  <p className="mt-1 text-muted">
                                    {fullMarks
                                      ? "Tačno"
                                      : answer.earnedPoints > 0
                                        ? "Djelimično tačno"
                                        : "Netačno"}{" "}
                                    · {answer.earnedPoints} od {question.points} bodova
                                  </p>
                                </>
                              )}
                            </div>
                          </details>
                        </td>
                      );
                    })}

                    <td className="px-3 py-2.5 text-center font-semibold tabular-nums">
                      {attempt ? (
                        <>
                          {attempt.score}
                          <span className="text-xs font-normal text-muted">
                            /{maxPoints}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center tabular-nums text-muted">
                      {attempt ? `${percent(attempt.score, maxPoints)}%` : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      {attempt && attempt.status === "submitted" ? (
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className="inline-flex h-7 min-w-7 items-center justify-center rounded-xs bg-forest-wash px-1.5 text-sm font-bold text-forest-deep"
                            title={attempt.gradeOverride !== null ? `Ručno promijenjeno (automatski prijedlog: ${autoGrade(attempt.score, maxPoints)})` : "Automatska ocjena iz procenta"}
                          >
                            {effectiveGrade(attempt.score, maxPoints, attempt.gradeOverride)}
                            {attempt.gradeOverride !== null ? <span className="text-[9px]">*</span> : null}
                            {pendingByAttempt.has(attempt.id) ? (
                              <span title="Privremeno: pisani odgovori čekaju pregled">?</span>
                            ) : null}
                          </span>
                          <GradeSelect sessionId={session.id} attemptId={attempt.id} auto={autoGrade(attempt.score, maxPoints)} override={attempt.gradeOverride} />
                        </span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-rule text-xs">
                <td className="sticky left-0 z-10 bg-paper px-4 py-2.5 font-semibold">
                  Tačan odgovor
                </td>
                {questionRows.map((question) => (
                  <td key={question.id} className="px-1.5 py-2.5 text-center">
                    {question.type === "text" ? (
                      <span className="text-muted" title="Pisani odgovor boduje nastavnik">
                        –
                      </span>
                    ) : (
                      <span
                        className="inline-flex items-center gap-0.5 font-semibold text-forest-deep"
                        title={answerTitle(question, correctValue(question))}
                      >
                        {question.type === "tf" ? null : (
                          <Check className="h-3 w-3" />
                        )}
                        {question.type === "matching"
                          ? `${question.pairs?.length ?? 0}/${question.pairs?.length ?? 0}`
                          : answerLabel(question, question.correct)}
                      </span>
                    )}
                  </td>
                ))}
                <td className="px-3 py-2.5 text-center font-semibold text-muted">
                  {maxPoints}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <section className="mt-8">
        <div className="mb-4">
          <h2 className="section-title">Uspješnost po pitanju</h2>
          <p className="text-xs text-muted">
            Korisno za osvrt na početku sljedećeg časa.
          </p>
        </div>
        <ul className="divide-y divide-rule-soft">
          {questionRows.map((question, index) => {
            const questionAnswers = answerRows.filter(
              (answer) => answer.questionId === question.id,
            );
            const correctCount = questionAnswers.filter(
              (answer) => answer.isCorrect,
            ).length;
            // Pisani: prosječan udio bodova na pregledanim odgovorima.
            const isText = question.type === "text";
            const graded = isText
              ? questionAnswers.filter(
                  (answer) =>
                    submittedIds.has(answer.attemptId) && !isTextPending(answer.value),
                )
              : [];
            const pct = isText
              ? graded.length > 0 && question.points > 0
                ? Math.round(
                    (graded.reduce((total, answer) => total + answer.earnedPoints, 0) /
                      (graded.length * question.points)) *
                      100,
                  )
                : 0
              : questionAnswers.length > 0
                ? Math.round((correctCount / questionAnswers.length) * 100)
                : 0;

            return (
              <li key={question.id} className="py-3.5">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-xs bg-paper text-[10px] font-semibold text-muted">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className="line-clamp-2 text-sm"
                      dir="auto"
                      title={question.prompt}
                    >
                      {question.prompt}
                    </p>
                    <div className="mt-2 flex items-center gap-3">
                      <div className="h-px flex-1 bg-rule">
                        <div
                          className={pct >= 60 ? "h-px bg-forest" : "h-px bg-pencil"}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="min-w-16 whitespace-nowrap text-right font-data text-xs text-muted">
                        {isText
                          ? graded.length > 0
                            ? `pregledano ${graded.length} · ${pct}%`
                            : "nema pregledanih"
                          : `${correctCount}/${questionAnswers.length} · ${pct}%`}
                      </span>
                    </div>
                  </div>
                  {question.type === "tf" ? (
                    <span className="text-[0.7rem] text-muted">
                      T/N
                    </span>
                  ) : question.type === "cloze" ? (
                    <span className="text-[0.7rem] text-muted">
                      dopuna
                    </span>
                  ) : (
                    <span className="text-[0.7rem] text-muted">
                      {question.type === "text"
                        ? "pisani"
                        : question.type === "ordering"
                          ? "redoslijed"
                          : "odgovor"}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <p className="mt-4 flex items-center gap-1.5 text-xs text-muted no-print">
        {submitted.length === 0 ? (
          <>
            <X className="h-3.5 w-3.5" />
            Još niko nije predao test.
          </>
        ) : (
          <>
            <Check className="h-3.5 w-3.5" />
            Rezultati su odmah dostupni u pregledu uspjeha odjeljenja.
          </>
        )}
      </p>
    </>
  );
}
