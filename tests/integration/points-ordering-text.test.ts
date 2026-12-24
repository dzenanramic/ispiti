import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { setTextPointsAction } from "@/app/actions/grading";
import { duplicateQuizAction, saveQuizAction } from "@/app/actions/quizzes";
import { closeSessionAction, setManualScoreAction } from "@/app/actions/sessions";
import { db } from "@/db";
import { answers, attempts, questions } from "@/db/schema";
import { finalizeAttempt } from "@/lib/attempts";
import type { QuestionInput } from "@/lib/types";
import {
  answer,
  asTeacher,
  createAttempt,
  createClass,
  createSession,
  createStudents,
  createTeacher,
  getAttempt,
  join,
  live,
  redirectOf,
  resetDb,
  submit,
  type QuizFixture,
} from "./helpers";

beforeEach(resetDb);

const ITEMS = ["الأول", "الثاني", "الثالث", "الرابع"];
const MODEL = "Tajni uzorni odgovor";

const ORDERING: QuestionInput = {
  type: "ordering",
  prompt: "Poredaj po redu.",
  options: ITEMS,
  correct: [0, 1, 2, 3],
  points: 8,
};
const TEXT: QuestionInput = {
  type: "text",
  prompt: "Objasni hadis.",
  options: [],
  correct: MODEL,
  points: 5,
};
const CLOZE: QuestionInput = {
  type: "cloze_multi",
  prompt: "_____ i _____ i _____",
  options: ["a", "b", "c"],
  correct: [0, 1, 2],
  points: 9,
};

async function save(questionsInput: QuestionInput[]) {
  const teacher = await createTeacher();
  const cls = await createClass(teacher);
  const result = await asTeacher(teacher, () =>
    saveQuizAction({ classId: cls.id, title: "Kviz", lesson: "", questions: questionsInput }),
  );
  return { teacher, cls, result };
}

async function rowsOf(quizId: string) {
  return db
    .select()
    .from(questions)
    .where(eq(questions.quizId, quizId))
    .orderBy(questions.position);
}

/** Sačuvan kviz (ordering, text, cloze_multi), aktivna sesija i učenici. */
async function classroom() {
  const { teacher, cls, result } = await save([ORDERING, TEXT, CLOZE]);
  if (!result.ok) throw new Error(result.error);
  const rows = await rowsOf(result.id);
  const [ordering, text, cloze] = rows;
  const students = await createStudents(cls, 3);
  const session = await createSession({ id: result.id } as QuizFixture, cls, "active");
  return { teacher, cls, students, session, ordering, text, cloze };
}

async function attemptByToken(token: string) {
  const [row] = await db.select().from(attempts).where(eq(attempts.token, token));
  return row;
}

async function answerRow(attemptId: string, questionId: string) {
  const rows = await db.select().from(answers).where(eq(answers.attemptId, attemptId));
  return rows.find((row) => row.questionId === questionId);
}

describe("bodovi pri čuvanju", () => {
  it("podrazumijeva 1 po dijelu, a 1 za tekst i jednodijelne", async () => {
    const { result } = await save([
      { ...ORDERING, points: undefined },
      { ...TEXT, points: undefined, correct: "" },
      { ...CLOZE, points: undefined },
      { type: "tf", prompt: "Tvrdnja.", options: [], correct: true, points: 4 },
    ]);
    if (!result.ok) throw new Error(result.error);
    const rows = await rowsOf(result.id);
    expect(rows.map((row) => row.points)).toEqual([4, 1, 3, 4]);
    expect(rows[1]).toMatchObject({ options: [], correct: "" });
  });

  it.each<[string, QuestionInput, string]>([
    ["nedjeljivo", { ...CLOZE, points: 10 }, "bodovi (10) moraju biti djeljivi brojem praznina (3)."],
    ["nedjeljive stavke", { ...ORDERING, points: 6 }, "djeljivi brojem stavki (4)."],
    ["nula", { ...TEXT, points: 0 }, "cijeli broj od 1 do 100"],
    ["previše", { ...TEXT, points: 101 }, "cijeli broj od 1 do 100"],
    ["decimalno", { ...TEXT, points: 1.5 }, "cijeli broj od 1 do 100"],
    ["nije permutacija", { ...ORDERING, correct: [0, 0, 1, 2] }, "neispravan redoslijed"],
    ["iste stavke", { ...ORDERING, options: ["a", "a", "b", "c"] }, "ponavljaju"],
    ["jedna stavka", { ...ORDERING, options: ["a"], correct: [0] }, "najmanje dvije"],
    ["tekst kao odgovor drugog tipa", { ...CLOZE, correct: "a" }, "tačan odgovor"],
    ["dug uzorni odgovor", { ...TEXT, correct: "a".repeat(3001) }, "duži od 3000"],
  ])("odbija: %s", async (_name, question, message) => {
    const { result } = await save([question]);
    expect(result).toEqual({ ok: false, error: expect.stringContaining(message) });
    if (!result.ok) expect(result.error).toMatch(/^Pitanje 1: /);
  });

  it("miješa stavke redanja i duplikat čuva sve", async () => {
    // Dvije stavke smiju ostati u tačnom redoslijedu: kad bi uvijek bile
    // zamijenjene, učenik bi unaprijed znao odgovor.
    const two: QuestionInput = { ...ORDERING, options: ["x", "y"], correct: [0, 1], points: 2 };
    const { teacher, result } = await save([
      ...Array.from({ length: 20 }, () => two),
      // Permutacija koja nije identitet: tačan redoslijed je `correct` po opcijama.
      { ...ORDERING, correct: [3, 2, 1, 0] },
      TEXT,
    ]);
    if (!result.ok) throw new Error(result.error);
    const rows = await rowsOf(result.id);
    const inOrder = (row: (typeof rows)[number]) =>
      (row.correct as number[]).map((index) => row.options[index]);

    for (const row of rows.slice(0, 20)) {
      expect(inOrder(row)).toEqual(["x", "y"]);
    }
    expect(new Set(rows.slice(0, 20).map((row) => row.options.join()))).toEqual(
      new Set(["x,y", "y,x"]),
    );
    expect(inOrder(rows[20])).toEqual([...ITEMS].reverse());
    expect(rows[20].options).not.toEqual([...ITEMS].reverse());

    await redirectOf(asTeacher(teacher, () => duplicateQuizAction(result.id)));
    const all = await db.select().from(questions);
    const pick = (row: (typeof rows)[number]) => [
      row.position,
      row.type,
      row.options,
      row.correct,
      row.points,
    ];
    const copy = all
      .filter((row) => row.quizId !== result.id)
      .sort((a, b) => a.position - b.position);
    expect(copy.map(pick)).toEqual(rows.map(pick));
  });
});

describe("tok redanja i napisanog odgovora", () => {
  it("provjerava oblik odgovora i ne prima bodove od učenika", async () => {
    const { students, session, ordering, text, cloze } = await classroom();
    const attempt = await createAttempt(session, students[0]);

    for (const value of [[0, 0], [4], [-2], [0, 1, 2, 3, -1], "0123", 1]) {
      expect((await answer(attempt.token, ordering.id, value)).status).toBe(400);
    }
    for (const value of [{ text: "a", points: 5 }, 1, true, [0], "a".repeat(3001)]) {
      expect((await answer(attempt.token, text.id, value as never)).status).toBe(400);
    }
    expect((await answer(attempt.token, cloze.id, "a")).status).toBe(400);
    expect(await db.select().from(answers)).toHaveLength(0);

    expect((await answer(attempt.token, ordering.id, [-1, -1, 2])).status).toBe(200);
    expect((await answer(attempt.token, text.id, "a".repeat(3000))).status).toBe(200);
    expect(await answerRow(attempt.id, text.id)).toMatchObject({
      value: { points: null },
      earnedPoints: 0,
    });
  });

  it("učenik predaje, ništa ne curi, nastavnik boduje, ručni rezultat ostaje", async () => {
    const { teacher, students, session, ordering, text, cloze } = await classroom();
    const { body: joined } = await join(session.code, students[0].id);
    const token = joined.token!;

    // Dva tačna mjesta od četiri: 4 boda.
    const right = ordering.correct as number[];
    await answer(token, ordering.id, [right[0], right[1], right[3], right[2]]);
    await answer(token, text.id, "Moj odgovor");
    await answer(token, cloze.id, [0, 1, -1]); // 6 bodova

    const active = await getAttempt(token);
    const json = JSON.stringify(active.body);
    expect(json).not.toContain(MODEL);
    expect(json).not.toMatch(/"(correct|isCorrect|earnedPoints|score)"/);
    expect((active.body.questions as { points: number }[]).map((q) => q.points)).toEqual([8, 5, 9]);
    const saved = active.body.saved as { questionId: string; value: unknown }[];
    expect(saved.find((row) => row.questionId === text.id)!.value).toBe("Moj odgovor");

    const attempt = await attemptByToken(token);
    const grade = (points: number, overrides: Record<string, string> = {}) =>
      asTeacher(teacher, () =>
        setTextPointsAction({
          sessionId: session.id,
          attemptId: attempt.id,
          questionId: text.id,
          points,
          ...overrides,
        }),
      );

    expect(await grade(3)).toMatchObject({ ok: false, error: "Test još nije predan." });

    expect((await submit(token)).status).toBe(200);
    expect((await attemptByToken(token)).score).toBe(10);
    const pending = async () => {
      const { body } = await asTeacher(teacher, () => live(session.id));
      const rows = body.students as { id: string; attempt: { pendingText: number } | null }[];
      return rows.find((row) => row.id === students[0].id)!.attempt!.pendingText;
    };
    expect(await pending()).toBe(1);

    expect((await grade(6)).ok).toBe(false);
    expect((await grade(-1)).ok).toBe(false);
    expect((await grade(1.5)).ok).toBe(false);
    expect((await grade(1, { questionId: cloze.id })).ok).toBe(false);
    const other = await createTeacher();
    const refused = await asTeacher(other, () =>
      setTextPointsAction({
        sessionId: session.id,
        attemptId: attempt.id,
        questionId: text.id,
        points: 5,
      }),
    );
    expect(refused).toEqual({ ok: false, error: "Nemaš pristup ovom testu." });
    expect((await attemptByToken(token)).score).toBe(10);

    expect(await grade(3)).toEqual({ ok: true, score: 13 });
    expect(await pending()).toBe(0);
    expect(await answerRow(attempt.id, text.id)).toMatchObject({
      value: { text: "Moj odgovor", points: 3 },
      earnedPoints: 3,
      isCorrect: false,
    });
    // Ponovno zaključivanje ne dira dodijeljene bodove.
    expect(await finalizeAttempt(attempt.id, session.quizId)).toBe(13);
    expect((await answerRow(attempt.id, text.id))!.earnedPoints).toBe(3);

    await asTeacher(teacher, () => setManualScoreAction(session.id, students[0].id, 20));
    expect(await grade(5)).toEqual({ ok: true, score: 22 });
    expect(await grade(1)).toEqual({ ok: true, score: 18 });
    expect(JSON.stringify((await getAttempt(token)).body)).not.toContain(MODEL);

    // Ručni maksimum je zbir bodova pitanja (8 + 5 + 9).
    await asTeacher(teacher, () => setManualScoreAction(session.id, students[0].id, 999));
    expect((await attemptByToken(token)).score).toBe(22);
  });

  it("zatvaranje boduje; prazan i neodgovoren tekst ne čekaju pregled", async () => {
    const { teacher, students, session, ordering, text } = await classroom();
    const blank = await createAttempt(session, students[0]);
    const none = await createAttempt(session, students[1]);
    await answer(blank.token, text.id, "   ");
    await answer(blank.token, ordering.id, ordering.correct as number[]);
    await asTeacher(teacher, () => closeSessionAction(session.id));

    expect((await attemptByToken(blank.token)).score).toBe(8);
    const { body } = await asTeacher(teacher, () => live(session.id));
    for (const student of body.students as { attempt: { pendingText: number } | null }[]) {
      expect(student.attempt?.pendingText ?? 0).toBe(0);
    }
    const result = await asTeacher(teacher, () =>
      setTextPointsAction({
        sessionId: session.id,
        attemptId: none.id,
        questionId: text.id,
        points: 1,
      }),
    );
    expect(result).toEqual({ ok: false, error: "Učenik nije odgovorio na ovo pitanje." });
  });
});
