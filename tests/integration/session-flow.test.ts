import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { closeSessionAction, startSessionAction } from "@/app/actions/sessions";
import { db } from "@/db";
import { attempts, sessions } from "@/db/schema";
import {
  QUIZ_MAX_SCORE,
  answer,
  asShown,
  asTeacher,
  correctAnswer,
  createAttempt,
  createClassroom,
  createSession,
  getAttempt,
  join,
  leave,
  resetDb,
  revalidatePath,
  roster,
  submit,
  wrongAnswer,
} from "./helpers";

beforeEach(resetDb);

async function attemptByToken(token: string) {
  const [row] = await db.select().from(attempts).where(eq(attempts.token, token));
  return row;
}

/** Polja koja otkrivaju tačnost ne smiju se pojaviti nigdje u odgovoru. */
function expectNoAnswerData(body: unknown) {
  expect(JSON.stringify(body)).not.toMatch(/"(correct|isCorrect|earnedPoints|score|pairs)"/);
}

describe("tok učenika", () => {
  it("ulazak, odgovori na sve tipove i predaja daju puni rezultat", async () => {
    const { teacher, cls, students, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "lobby");

    const list = await roster(session.code);
    expect(list.status).toBe(200);
    expectNoAnswerData(list.body);

    const joined = await join(session.code, students[0].id);
    expect(joined.status).toBe(200);
    const token = joined.body.token!;
    expect((await getAttempt(token)).body.status).toBe("lobby");

    await asTeacher(teacher, () => startSessionAction(session.id));
    expect(revalidatePath).toHaveBeenCalledWith(`/teacher/sessions/${session.id}`);

    const active = await getAttempt(token);
    expect(active.body.status).toBe("active");
    expect(active.body.questions).toHaveLength(quiz.questions.length);
    expectNoAnswerData(active.body);

    for (const question of quiz.questions) {
      const value = await asShown(token, question, correctAnswer(question));
      const saved = await answer(token, question.id, value);
      expect(saved).toMatchObject({ status: 200, body: { ok: true } });
    }
    // Vraćeni sačuvani odgovori također ne smiju nositi tačnost.
    expectNoAnswerData((await getAttempt(token)).body);

    const submitted = await submit(token);
    expect(submitted.status).toBe(200);
    expectNoAnswerData(submitted.body);
    expectNoAnswerData((await getAttempt(token)).body);
    expect(await attemptByToken(token)).toMatchObject({
      status: "submitted",
      submitReason: "student",
      score: QUIZ_MAX_SCORE,
    });

    const late = await answer(token, quiz.byType.tf.id, wrongAnswer(quiz.byType.tf));
    expect(late.status).toBe(409);
  });

  it("isti telefon dobija isti pokušaj, a drugi telefon ne može uzeti ime", async () => {
    const { cls, students, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "lobby");
    const first = await join(session.code, students[0].id);

    const again = await join(session.code, students[0].id, { deviceToken: first.deviceToken });
    expect(again.body.token).toBe(first.body.token);
    expect((await join(session.code, students[0].id)).status).toBe(409);
    const otherName = await join(session.code, students[1].id, { deviceToken: first.deviceToken });
    expect(otherName.status).toBe(409);
    expect(await db.select().from(attempts)).toHaveLength(1);
  });

  it.each([
    ["zatvorena sesija", "closed", {}],
    ["zaključan ulaz", "lobby", { joinLocked: true }],
    ["isteklo vrijeme", "expired", {}],
  ] as const)("ne prima učenika: %s", async (_name, state, values) => {
    const { cls, students, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, state, values);

    expect((await join(session.code, students[0].id)).status).toBe(410);
    expect(await db.select().from(attempts)).toHaveLength(0);
  });

  it("bilježi napuštanje stranice tokom testa", async () => {
    const { cls, students, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "active");
    const attempt = await createAttempt(session, students[0]);

    expect((await leave(attempt.token)).body).toMatchObject({ leaveCount: 1 });
    expect((await attemptByToken(attempt.token)).leftAt).not.toBeNull();
  });
});

describe("zatvaranje pokrenutog testa", () => {
  it.each(["active", "expired"] as const)(
    "zaključuje sve pokušaje (%s), a predane ne dira",
    async (state) => {
      const { teacher, cls, students, quiz } = await createClassroom(3);
      const session = await createSession(quiz, cls, state);
      const { tf, matching } = quiz.byType;
      const partial = await createAttempt(session, students[0], {
        answered: [
          { question: tf, value: correctAnswer(tf) },
          { question: matching, value: [0, -1] },
        ],
      });
      const empty = await createAttempt(session, students[1]);
      const done = await createAttempt(session, students[2], {
        status: "submitted",
        score: 5,
        submittedAt: new Date(Date.now() - 1000),
        submitReason: "student",
      });

      await asTeacher(teacher, () => closeSessionAction(session.id));

      const [closed] = await db.select().from(sessions).where(eq(sessions.id, session.id));
      expect(closed.status).toBe("closed");
      expect(closed.closedAt).not.toBeNull();
      expect(await attemptByToken(partial.token)).toMatchObject({
        status: "submitted",
        submitReason: "closed",
        score: 2,
      });
      expect(await attemptByToken(empty.token)).toMatchObject({
        status: "submitted",
        submitReason: "closed",
        score: 0,
      });
      expect(await attemptByToken(done.token)).toEqual(done);
      expect((await answer(empty.token, tf.id, correctAnswer(tf))).status).toBe(409);
    },
  );
});
