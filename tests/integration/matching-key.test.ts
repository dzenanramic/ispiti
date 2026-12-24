import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { closeSessionAction } from "@/app/actions/sessions";
import { POST as answerPost } from "@/app/api/attempt/[token]/answer/route";
import ResultsPage from "@/app/teacher/sessions/[id]/results/page";
import { db } from "@/db";
import { answers, attempts, questions } from "@/db/schema";
import {
  answer,
  asTeacher,
  callRoute,
  createAttempt,
  createClassroom,
  createSession,
  getAttempt,
  join,
  resetDb,
  roster,
  submit,
} from "./helpers";

beforeEach(resetDb);

/** Ono što učenik „zna“: koji desni pojam ide uz koji lijevi. */
const PAIRS = [
  { left: "Austrija", right: "Beč" },
  { left: "Italija", right: "Rim" },
  { left: "كِتَابٌ", right: "knjiga" },
  { left: "قَلَمٌ", right: "olovka" },
  { left: "Francuska", right: "Pariz" },
];
const KNOWN = new Map(PAIRS.map((pair) => [pair.left, pair.right]));

type StudentQuestion = {
  id: string;
  type: string;
  left?: string[];
  right?: string[];
};
type StudentView = {
  status: string;
  questions: StudentQuestion[];
  saved: { questionId: string; value: number[] }[];
};

async function setup(studentCount = 3) {
  const classroom = await createClassroom(studentCount);
  const question = classroom.quiz.byType.matching;
  await db
    .update(questions)
    .set({ pairs: PAIRS, points: PAIRS.length })
    .where(eq(questions.id, question.id));
  const session = await createSession(classroom.quiz, classroom.cls, "active");
  return { ...classroom, session, questionId: question.id };
}

/** Učitava test kao telefon i vraća pitanje povezivanja i sačuvani odgovor. */
async function open(token: string, questionId: string) {
  const { body } = await getAttempt(token);
  const view = body as unknown as StudentView;
  const question = view.questions.find((row) => row.id === questionId)!;
  return {
    body,
    left: question.left!,
    right: question.right!,
    question,
    saved: view.saved.find((row) => row.questionId === questionId)?.value,
  };
}

/** Indeksi koje bi poslao učenik koji za svaki lijevi pojam tapne željeni tekst. */
function tap(
  shown: { left: string[]; right: string[] },
  choose: (left: string) => string | null,
): number[] {
  return shown.left.map((left) => {
    const text = choose(left);
    if (text === null) return -1;
    const index = shown.right.indexOf(text);
    expect(index).toBeGreaterThanOrEqual(0);
    return index;
  });
}

async function storedAnswer(token: string, questionId: string) {
  const rows = await db
    .select({
      questionId: answers.questionId,
      value: answers.value,
      earnedPoints: answers.earnedPoints,
      isCorrect: answers.isCorrect,
    })
    .from(answers)
    .innerJoin(attempts, eq(answers.attemptId, attempts.id))
    .where(eq(attempts.token, token));
  return rows.find((row) => row.questionId === questionId);
}

async function scoreOf(token: string) {
  const [row] = await db
    .select({ score: attempts.score })
    .from(attempts)
    .where(eq(attempts.token, token));
  return row.score;
}

describe("ključ povezivanja ne ide učeniku", () => {
  it("odgovor nosi samo dvije kolone, bez veze među njima", async () => {
    const { students, session, questionId } = await setup();
    const { body: joined } = await join(session.code, students[0].id);
    const shown = await open(joined.token!, questionId);

    expect(JSON.stringify(shown.body)).not.toContain('"pairs"');
    expect(Object.keys(shown.question).sort()).toEqual(
      ["id", "left", "options", "points", "position", "prompt", "right", "type"],
    );
    expect(shown.left).toEqual(PAIRS.map((pair) => pair.left));
    expect([...shown.right].sort()).toEqual(PAIRS.map((pair) => pair.right).sort());
  });

  it("raspored zavisi od pokušaja", async () => {
    const { students, session, questionId } = await setup(8);
    const orders = new Set<string>();
    for (const student of students) {
      const attempt = await createAttempt(session, student);
      orders.add((await open(attempt.token, questionId)).right.join("|"));
    }
    expect(orders.size).toBeGreaterThan(1);
  });

  it("spisak imena, predaja i zatvoren test ne nose pojmove", async () => {
    const { teacher, students, session, questionId } = await setup();
    const { body: joined, deviceToken } = await join(session.code, students[0].id);
    const token = joined.token!;
    const shown = await open(token, questionId);
    const saved = await answer(token, questionId, tap(shown, (left) => KNOWN.get(left)!));
    expect(saved.body).toEqual({ ok: true });

    const bodies: unknown[] = [(await roster(session.code, { deviceToken })).body];
    bodies.push((await submit(token)).body, (await getAttempt(token)).body);
    await asTeacher(teacher, () => closeSessionAction(session.id));
    bodies.push((await getAttempt(token)).body);
    bodies.push((await roster(session.code, { deviceToken })).body);

    const text = JSON.stringify(bodies);
    expect(text).not.toContain('"pairs"');
    for (const pair of PAIRS) expect(text).not.toContain(pair.right);
  });
});

describe("bodovanje kroz prikazani raspored", () => {
  const swap: Record<string, string | null> = {
    // Dva tačna, dva zamijenjena i jedan nespojen.
    Austrija: "Beč",
    Italija: "Rim",
    "كِتَابٌ": "olovka",
    "قَلَمٌ": "knjiga",
    Francuska: null,
  };
  const rotated = new Map(
    PAIRS.map((pair, i) => [pair.left, PAIRS[(i + 1) % PAIRS.length].right]),
  );

  it.each([
    ["sve tačno", (left: string) => KNOWN.get(left)!, [0, 1, 2, 3, 4], 5],
    ["djelimično", (left: string) => swap[left], [0, 1, 3, 2, -1], 2],
    ["sve netačno", (left: string) => rotated.get(left)!, [1, 2, 3, 4, 0], 0],
    ["ništa spojeno", () => null, [-1, -1, -1, -1, -1], 0],
  ])("%s", async (_name, choose, stored, points) => {
    const { students, session, questionId } = await setup();
    // Više učenika, da se provjeri više različitih rasporeda.
    for (const student of students) {
      const { body: joined } = await join(session.code, student.id);
      const token = joined.token!;
      const shown = await open(token, questionId);
      const sent = tap(shown, choose);

      expect((await answer(token, questionId, sent)).status).toBe(200);
      expect(await storedAnswer(token, questionId)).toMatchObject({
        value: stored,
        earnedPoints: points,
        isCorrect: points === PAIRS.length,
      });

      // Ponovno učitavanje: isti raspored i isti odabiri.
      const again = await open(token, questionId);
      expect(again.right).toEqual(shown.right);
      expect(again.saved).toEqual(sent);

      expect((await submit(token)).status).toBe(200);
      expect(await scoreOf(token)).toBe(points);
    }
  });

  it("odgovor sačuvan prije izmjene prikazuje se na istim pojmovima", async () => {
    const { quiz, students, session, questionId } = await setup();
    const question = { ...quiz.byType.matching, pairs: PAIRS, points: PAIRS.length };
    const attempt = await createAttempt(session, students[0], {
      answered: [{ question, value: [0, 2, -1] }],
    });

    const shown = await open(attempt.token, questionId);
    expect(shown.saved!.map((d) => (d < 0 ? null : shown.right[d]))).toEqual([
      "Beč",
      "knjiga",
      null,
    ]);
  });

  it("odbija indekse van opsega i stari oblik bez oznake, i ništa ne upisuje", async () => {
    const { students, session, questionId } = await setup();
    const attempt = await createAttempt(session, students[0]);

    for (const value of [[5], [-2], [0, 1, 2, 3, 4, 0]]) {
      expect((await answer(attempt.token, questionId, value)).status).toBe(400);
    }

    const old = await callRoute(
      answerPost,
      { token: attempt.token },
      { method: "POST", body: { questionId, value: [0, 1, 2, 3, 4] } },
    );
    expect(old.status).toBe(409);
    expect(old.body).toEqual({ error: "Osvježi stranicu pa ponovo spoji parove." });
    expect(await storedAnswer(attempt.token, questionId)).toBeUndefined();
  });

  it("nastavnik u rezultatima vidi pojmove koje je učenik spojio", async () => {
    const { teacher, students, session, questionId } = await setup();
    const { body: joined } = await join(session.code, students[0].id);
    const token = joined.token!;
    const shown = await open(token, questionId);
    await answer(token, questionId, tap(shown, (left) => swap[left]));
    await submit(token);

    const html = renderToStaticMarkup(
      await asTeacher(teacher, () => ResultsPage({ params: Promise.resolve({ id: session.id }) })),
    ).replaceAll("<!-- -->", "");

    expect(html).toContain(
      "1. ✓ Austrija → Beč  ·  2. ✓ Italija → Rim  ·  3. ✗ كِتَابٌ → olovka  ·  " +
        "4. ✗ قَلَمٌ → knjiga  ·  5. ✗ Francuska → —",
    );
  });
});
