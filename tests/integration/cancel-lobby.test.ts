import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
  closeSessionAction,
  setManualScoreAction,
  startSessionAction,
} from "@/app/actions/sessions";
import { db } from "@/db";
import { attempts, sessions } from "@/db/schema";
import { finalizeAttempt } from "@/lib/attempts";
import {
  answer,
  asTeacher,
  correctAnswer,
  createAttempt,
  createClassroom,
  createSession,
  exportClass,
  getAttempt,
  join,
  resetDb,
  roster,
  submit,
} from "./helpers";

beforeEach(resetDb);

function attemptsOf(sessionId: string) {
  return db.select().from(attempts).where(eq(attempts.sessionId, sessionId));
}

async function sessionById(id: string) {
  const [row] = await db.select().from(sessions).where(eq(sessions.id, id));
  return row;
}

describe("otkazivanje testa iz lobija", () => {
  it("briše pokušaje, a CSV odjeljenja ostaje isti", async () => {
    const { teacher, cls, students, quiz } = await createClassroom();
    const earlier = await createSession(quiz, cls, "closed");
    await createAttempt(earlier, students[0], {
      status: "submitted",
      score: 5,
      submittedAt: new Date(),
      submitReason: "student",
    });
    const before = await asTeacher(teacher, () => exportClass(cls.id));
    expect(before.status).toBe(200);

    const session = await createSession(quiz, cls, "lobby");
    const first = await join(session.code, students[0].id);
    const second = await join(session.code, students[1].id);
    expect(await attemptsOf(session.id)).toHaveLength(2);

    await asTeacher(teacher, () => closeSessionAction(session.id));

    expect((await sessionById(session.id)).status).toBe("closed");
    expect(await attemptsOf(session.id)).toHaveLength(0);
    expect((await asTeacher(teacher, () => exportClass(cls.id))).body).toBe(before.body);
    // Ono što telefon koji čeka dobija: 404, pa spisak sa zatvorenom sesijom.
    for (const joined of [first, second]) {
      expect((await getAttempt(joined.body.token!)).status).toBe(404);
      const list = await roster(session.code, { deviceToken: joined.deviceToken });
      expect(list.body).toMatchObject({ session: { status: "closed" }, me: null });
    }
  });

  it("zadržava ručno upisan rezultat", async () => {
    const { teacher, cls, students, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "lobby");
    // Jedan učenik je ušao pa dobio ručni rezultat, drugi ga ima bez ulaska.
    await join(session.code, students[0].id);
    await join(session.code, students[2].id);
    await asTeacher(teacher, () => setManualScoreAction(session.id, students[0].id, 4));
    await asTeacher(teacher, () => setManualScoreAction(session.id, students[1].id, 6));

    await asTeacher(teacher, () => closeSessionAction(session.id));

    const rows = await attemptsOf(session.id);
    expect(rows.map((row) => [row.studentId, row.score, row.submitReason]).sort()).toEqual(
      [
        [students[0].id, 4, "manual"],
        [students[1].id, 6, "manual"],
      ].sort(),
    );
  });

  // Stanje nakon utrke: ulazak je upisan poslije otkazivanja.
  it("preostali pokušaj se ne zaključuje", async () => {
    const { cls, students, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "closed", {
      startedAt: null,
      endsAt: null,
    });
    const attempt = await createAttempt(session, students[0]);

    const polled = await getAttempt(attempt.token);
    expect(polled).toMatchObject({ status: 200, body: { status: "closed" } });
    for (const reason of ["student", "time", "left"] as const) {
      expect((await submit(attempt.token, reason)).status).toBe(409);
    }
    expect((await answer(attempt.token, quiz.byType.tf.id, correctAnswer(quiz.byType.tf))).status)
      .toBe(409);
    expect(await finalizeAttempt(attempt.id, quiz.id, "closed")).toBe(0);
    expect(await attemptsOf(session.id)).toEqual([attempt]);
  });

  it("istovremeni start i otkazivanje ne brišu pokušaje pokrenutog testa", async () => {
    const outcomes = { started: 0, cancelled: 0 };
    // Zatvaranje čeka 700 ms prije transakcije, pa start gađamo oko tog trenutka.
    const delays = [0, 600, 690, 695, 700, 700, 702, 705, 708, 710, 715, 720, 750, 850];
    await Promise.all(
      delays.map(async (delay) => {
        const { teacher, cls, students, quiz } = await createClassroom();
        const session = await createSession(quiz, cls, "lobby");
        await createAttempt(session, students[0]);
        await createAttempt(session, students[1]);

        const [, start] = await Promise.allSettled([
          asTeacher(teacher, () => closeSessionAction(session.id)),
          new Promise((resolve) => setTimeout(resolve, delay)).then(() =>
            asTeacher(teacher, () => startSessionAction(session.id)),
          ),
        ]);

        const row = await sessionById(session.id);
        const rows = await attemptsOf(session.id);
        expect(row.status).toBe("closed");
        if (start.status === "fulfilled") {
          outcomes.started += 1;
          expect(row.startedAt).not.toBeNull();
          expect(rows.map((attempt) => attempt.submitReason)).toEqual(["closed", "closed"]);
        } else {
          outcomes.cancelled += 1;
          expect(row.startedAt).toBeNull();
          expect(rows).toHaveLength(0);
        }
      }),
    );
    // Oba ishoda su se zaista desila.
    expect(outcomes.started).toBeGreaterThan(0);
    expect(outcomes.cancelled).toBeGreaterThan(0);
  });

  it("otkazivanje čeka pokretanje koje je u toku i ne briše pokušaje", async () => {
    const { teacher, cls, students, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "lobby");
    await createAttempt(session, students[0]);

    let closing: Promise<void> | undefined;
    // Pokretanje drži zaključan red dok zatvaranje uđe u svoju transakciju.
    await db.transaction(async (tx) => {
      await tx
        .update(sessions)
        .set({ status: "active", startedAt: new Date(), endsAt: new Date(Date.now() + 300_000) })
        .where(eq(sessions.id, session.id));
      closing = asTeacher(teacher, () => closeSessionAction(session.id));
      await new Promise((resolve) => setTimeout(resolve, 1500));
    });
    await closing;

    expect((await sessionById(session.id)).status).toBe("closed");
    expect(await attemptsOf(session.id)).toMatchObject([
      { status: "submitted", submitReason: "closed" },
    ]);
  });

  it("ulazak koji se utrkuje s otkazivanjem ne dobija nulu", async () => {
    const delays = [650, 690, 695, 700, 702, 705, 708, 712, 720, 750];
    await Promise.all(
      delays.map(async (delay) => {
        const { teacher, cls, students, quiz } = await createClassroom();
        const session = await createSession(quiz, cls, "lobby");

        const [, joined] = await Promise.all([
          asTeacher(teacher, () => closeSessionAction(session.id)),
          new Promise((resolve) => setTimeout(resolve, delay)).then(() =>
            join(session.code, students[0].id),
          ),
        ]);

        if (joined.body.token) {
          const polled = await getAttempt(joined.body.token);
          if (polled.status !== 404) expect(polled.body.status).toBe("closed");
          expect([404, 409]).toContain((await submit(joined.body.token)).status);
        } else {
          expect(joined.status).toBe(410);
        }
        const rows = await attemptsOf(session.id);
        expect(rows.filter((row) => row.status !== "joined")).toEqual([]);
      }),
    );
  });
});

describe("kraj pokrenutog testa", () => {
  it("zaključuje i pokušaje bez odgovora", async () => {
    const { teacher, cls, students, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "lobby");
    const answered = await join(session.code, students[0].id);
    await join(session.code, students[1].id);
    await asTeacher(teacher, () => startSessionAction(session.id));
    await answer(answered.body.token!, quiz.byType.tf.id, correctAnswer(quiz.byType.tf));

    await asTeacher(teacher, () => closeSessionAction(session.id));

    const rows = await attemptsOf(session.id);
    expect(rows.map((row) => [row.status, row.submitReason, row.score]).sort()).toEqual([
      ["submitted", "closed", 0],
      ["submitted", "closed", 1],
    ]);
  });
});
