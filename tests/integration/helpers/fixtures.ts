/**
 * Podaci za testove, upisani direktno u bazu (bez actions i bez limita).
 * Imena, emailovi, kodovi i tokeni su jedinstveni pri svakom pozivu.
 */
import { randomUUID } from "node:crypto";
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
  type AnswerValue,
  type QuestionType,
} from "@/db/schema";
import { generateCode } from "@/lib/codes";
import { earnedPoints, isFullyCorrect } from "@/lib/grading";

export type TeacherFixture = typeof teachers.$inferSelect;
export type ClassFixture = typeof classes.$inferSelect;
export type StudentFixture = typeof students.$inferSelect;
export type QuestionFixture = typeof questions.$inferSelect;
export type QuizFixture = typeof quizzes.$inferSelect & {
  questions: QuestionFixture[];
  /** Po jedno pitanje svakog tipa: `quiz.byType.matching`. */
  byType: Record<QuestionType, QuestionFixture>;
};
export type SessionFixture = typeof sessions.$inferSelect;
export type AttemptFixture = typeof attempts.$inferSelect;

export async function createTeacher(
  values: Partial<typeof teachers.$inferInsert> = {},
): Promise<TeacherFixture> {
  const [row] = await db
    .insert(teachers)
    .values({
      email: `nastavnik-${randomUUID()}@test.local`,
      name: "Test Nastavnik",
      // Nije ispravan bcrypt hash; za test prijave postavi pravi preko `values`.
      passwordHash: "x",
      // U prošlosti, da svježe izdat token sigurno važi.
      passwordChangedAt: new Date(Date.now() - 60_000),
      ...values,
    })
    .returning();
  return row;
}

export function createAdmin(
  values: Partial<typeof teachers.$inferInsert> = {},
): Promise<TeacherFixture> {
  return createTeacher({ name: "Test Admin", role: "admin", ...values });
}

export async function createClass(teacher: TeacherFixture): Promise<ClassFixture> {
  const [row] = await db
    .insert(classes)
    .values({ teacherId: teacher.id, name: "III-a", schoolYear: "2026/2027" })
    .returning();
  return row;
}

export async function createStudents(cls: ClassFixture, count = 3): Promise<StudentFixture[]> {
  return db
    .insert(students)
    .values(
      Array.from({ length: count }, (_, index) => ({
        classId: cls.id,
        name: `Učenik ${String(index + 1).padStart(2, "0")}`,
      })),
    )
    .returning();
}

/** Po jedno pitanje svakog tipa; ukupno 7 bodova (1 + 1 + 1 + 2 + 2). */
const QUESTIONS = [
  { type: "tf", prompt: "Zemlja je okrugla.", options: [], correct: true, pairs: [], points: 1 },
  { type: "single", prompt: "Koliko je 2 + 2?", options: ["3", "4", "5"], correct: 1, pairs: [], points: 1 },
  { type: "cloze", prompt: "Glavni grad BiH je _____.", options: ["Sarajevo", "Mostar"], correct: 0, pairs: [], points: 1 },
  {
    type: "cloze_multi",
    prompt: "Sunce izlazi na _____ (1), a zalazi na _____ (2).",
    options: ["zapadu", "istoku", "sjeveru"],
    correct: [1, 0],
    pairs: [],
    points: 2,
  },
  {
    type: "matching",
    prompt: "Poveži državu i glavni grad.",
    options: [],
    correct: true,
    pairs: [
      { left: "Austrija", right: "Beč" },
      { left: "Italija", right: "Rim" },
    ],
    points: 2,
  },
] satisfies Omit<typeof questions.$inferInsert, "quizId">[];

export const QUIZ_MAX_SCORE = 7;

export async function createQuiz(
  teacher: TeacherFixture,
  cls: ClassFixture,
): Promise<QuizFixture> {
  const [quiz] = await db
    .insert(quizzes)
    .values({ teacherId: teacher.id, classId: cls.id, title: "Test kviz" })
    .returning();
  const rows = await db
    .insert(questions)
    .values(QUESTIONS.map((question, position) => ({ ...question, quizId: quiz.id, position })))
    .returning();
  rows.sort((a, b) => a.position - b.position);
  const byType = Object.fromEntries(rows.map((row) => [row.type, row])) as QuizFixture["byType"];
  return { ...quiz, questions: rows, byType };
}

/** Vrijednost koju `/answer` i bodovanje smatraju potpuno tačnom. */
export function correctAnswer(question: QuestionFixture): AnswerValue {
  // `text` se ne boduje automatski; vraćeni uzorni odgovor je samo ispravnog oblika.
  return question.type === "matching"
    ? question.pairs.map((_, index) => index)
    : (question.correct as AnswerValue);
}

/** Ispravnog oblika, ali nosi 0 bodova. */
export function wrongAnswer(question: QuestionFixture): AnswerValue {
  switch (question.type) {
    case "tf":
      return !question.correct;
    case "single":
    case "cloze":
      return question.correct === 0 ? 1 : 0;
    case "cloze_multi":
      return (question.correct as number[]).map(() => -1);
    case "matching":
      return question.pairs.map(() => -1);
    case "ordering":
      return (question.correct as number[]).map(() => -1);
    case "text":
      return { text: "", points: null };
  }
}

/** `expired` je aktivna sesija kojoj je vrijeme prošlo, a niko je nije zatvorio. */
export type SessionState = "lobby" | "active" | "expired" | "closed";

/**
 * Jedno odjeljenje smije imati samo jednu otvorenu (lobby/active/expired)
 * sesiju. `values` pregazi bilo koju kolonu (npr. `joinLocked: true`).
 */
export async function createSession(
  quiz: QuizFixture,
  cls: ClassFixture,
  state: SessionState = "lobby",
  values: Partial<typeof sessions.$inferInsert> = {},
): Promise<SessionFixture> {
  const now = Date.now();
  const timing = {
    lobby: {},
    active: { startedAt: new Date(now), endsAt: new Date(now + 300_000) },
    // Više od 10 s tolerancije koju server daje.
    expired: { startedAt: new Date(now - 360_000), endsAt: new Date(now - 60_000) },
    closed: {
      startedAt: new Date(now - 360_000),
      endsAt: new Date(now - 60_000),
      closedAt: new Date(now - 60_000),
    },
  }[state];
  const [row] = await db
    .insert(sessions)
    .values({
      quizId: quiz.id,
      classId: cls.id,
      teacherId: cls.teacherId,
      code: generateCode(),
      status: state === "expired" ? "active" : state,
      ...timing,
      ...values,
    })
    .returning();
  return row;
}

/**
 * Pokušaj učenika (podrazumijevano `joined`), po želji sa već sačuvanim
 * odgovorima. Ne pravi vezu uređaja (`student_devices`); za to se pridruži
 * preko `join()` iz `routes.ts`.
 */
export async function createAttempt(
  session: SessionFixture,
  student: StudentFixture,
  {
    answered = [],
    ...values
  }: Partial<typeof attempts.$inferInsert> & {
    answered?: { question: QuestionFixture; value: AnswerValue }[];
  } = {},
): Promise<AttemptFixture> {
  const [attempt] = await db
    .insert(attempts)
    .values({
      sessionId: session.id,
      studentId: student.id,
      deviceToken: randomUUID(),
      token: randomUUID(),
      ...values,
    })
    .returning();

  if (answered.length > 0) {
    await db.insert(answers).values(
      answered.map(({ question, value }) => ({
        attemptId: attempt.id,
        questionId: question.id,
        value,
        isCorrect: isFullyCorrect(question, value),
        earnedPoints: earnedPoints(question, value),
      })),
    );
  }
  return attempt;
}

/** Nastavnik sa odjeljenjem, učenicima i kvizom — uobičajen početak testa. */
export async function createClassroom(studentCount = 3) {
  const teacher = await createTeacher();
  const cls = await createClass(teacher);
  const studentRows = await createStudents(cls, studentCount);
  const quiz = await createQuiz(teacher, cls);
  return { teacher, cls, students: studentRows, quiz };
}
