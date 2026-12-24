import { setTimeout as sleep } from "node:timers/promises";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { closeSessionAction } from "@/app/actions/sessions";
import { db } from "@/db";
import { answers, attempts, sessions, type AnswerValue } from "@/db/schema";
import { finalizeAttempt, finalizeAttemptTx } from "@/lib/attempts";
import {
  answer,
  asShown,
  asTeacher,
  correctAnswer,
  createAttempt,
  createClassroom,
  createSession,
  resetDb,
  wrongAnswer,
} from "./helpers";

beforeEach(resetDb);

/** Čeka dok neki upit u ovoj bazi ne stane na zaključavanju, ili dok `call` ne završi. */
async function blockedOrDone(call: Promise<unknown>): Promise<void> {
  let done = false;
  const settled = () => {
    done = true;
  };
  call.then(settled, settled);
  while (!done) {
    const [{ waiting }] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if (waiting > 0) return;
    await sleep(10);
  }
}

async function activeAttempt() {
  const { cls, students, quiz } = await createClassroom(1);
  const session = await createSession(quiz, cls, "active");
  const attempt = await createAttempt(session, students[0]);
  return { quiz, attempt, question: quiz.byType.tf };
}

function storedAnswers(attemptId: string) {
  return db.select().from(answers).where(eq(answers.attemptId, attemptId));
}

describe("zaključavanje pokušaja", () => {
  it("odgovor koji čeka na zaključivanje dobija 409 i ništa ne upisuje", async () => {
    const { quiz, attempt, question } = await activeAttempt();

    const { pending } = await db.transaction(async (tx) => {
      await tx.select().from(attempts).where(eq(attempts.id, attempt.id)).for("update");
      const pending = answer(attempt.token, question.id, correctAnswer(question));
      await blockedOrDone(pending);
      await finalizeAttemptTx(tx, attempt.id, quiz.id, "closed");
      // U omotaču, da transakcija ne čeka na odgovor koji čeka na nju.
      return { pending };
    });

    expect((await pending).status).toBe(409);
    expect(await storedAnswers(attempt.id)).toEqual([]);
  });

  it("zaključivanje čeka odgovor koji je u toku i boduje ga", async () => {
    const { quiz, attempt, question } = await activeAttempt();

    const { pending } = await db.transaction(async (tx) => {
      // Isto što drži ruta za odgovor: dijeljeni lock pa upis.
      await tx.select().from(attempts).where(eq(attempts.id, attempt.id)).for("share");
      await tx.insert(answers).values({
        attemptId: attempt.id,
        questionId: question.id,
        value: correctAnswer(question),
        isCorrect: true,
        earnedPoints: question.points,
      });
      const pending = finalizeAttempt(attempt.id, quiz.id, "closed");
      await blockedOrDone(pending);
      return { pending };
    });

    expect(await pending).toBe(question.points);
  });

  it("zaključivanje ne zaključava red sesije", async () => {
    const { quiz, attempt } = await activeAttempt();

    // Zatvaranje prvo drži sesiju pa traži pokušaje: predaja koja bi uz svoj
    // pokušaj zaključala i sesiju napravila bi s njim deadlock.
    const { pending } = await db.transaction(async (tx) => {
      await tx.select().from(sessions).where(eq(sessions.id, attempt.sessionId)).for("update");
      const pending = finalizeAttempt(attempt.id, quiz.id);
      await blockedOrDone(pending);
      // Ako `pending` čeka na sesiju, ovo je upravo redoslijed koji pravi deadlock.
      await tx.select().from(attempts).where(eq(attempts.id, attempt.id)).for("update");
      return { pending };
    });

    expect(await pending).toBe(0);
  });
});

describe("zatvaranje dok učenici odgovaraju", () => {
  it("bodovi i sačuvani odgovori se slažu, a kasni odgovori dobijaju 409", async () => {
    // Više rundi jer je utrka stvar trenutka.
    for (let round = 0; round < 3; round += 1) {
      await resetDb();
      const { teacher, cls, students, quiz } = await createClassroom(24);
      const session = await createSession(quiz, cls, "active");
      const created = await Promise.all(
        students.map((student) => createAttempt(session, student)),
      );

      // Povezivanje se šalje u prikazanim indeksima (drugačije po pokušaju), a
      // upisuje u izvornim; prevod se čita prije opterećenja i zatvaranja.
      const { matching } = quiz.byType;
      const shownCorrect = new Map(
        await Promise.all(
          created.map(
            async (attempt) =>
              [attempt.id, await asShown(attempt.token, matching, correctAnswer(matching))] as const,
          ),
        ),
      );

      /** Zadnja vrijednost sa odgovorom 200, po `pokušaj:pitanje`. */
      const accepted = new Map<string, AnswerValue>();
      const statuses = new Set<number>();

      // Svaki učenik šalje redom, bez pauze, dok ne bude odbijen. Greška u
      // ruti (500, uklj. deadlock) ovdje baca izuzetak i ruši test.
      const load = created.map(async (attempt) => {
        for (let i = 0; ; i += 1) {
          const question = quiz.questions[i % quiz.questions.length];
          // Naizmjenično tačno i netačno, da se prepisivanje vidi u bodovima.
          const value = (i % 2 === 0 ? correctAnswer : wrongAnswer)(question);
          const sent =
            question.type === "matching" && i % 2 === 0 ? shownCorrect.get(attempt.id)! : value;
          const { status } = await answer(attempt.token, question.id, sent);
          statuses.add(status);
          if (status !== 200) return;
          accepted.set(`${attempt.id}:${question.id}`, value);
        }
      });

      await sleep(100);
      await asTeacher(teacher, () => closeSessionAction(session.id));
      await Promise.all(load);

      expect([...statuses].sort()).toEqual([200, 409]);

      const finals = await db.select().from(attempts);
      const rows = await db.select().from(answers);
      for (const attempt of finals) {
        const own = rows.filter((row) => row.attemptId === attempt.id);
        expect(attempt.status).toBe("submitted");
        expect(attempt.score).toBe(own.reduce((total, row) => total + row.earnedPoints, 0));
        for (const row of own) {
          expect(row.updatedAt.getTime()).toBeLessThanOrEqual(attempt.submittedAt!.getTime());
        }
      }
      expect(
        Object.fromEntries(rows.map((row) => [`${row.attemptId}:${row.questionId}`, row.value])),
      ).toEqual(Object.fromEntries(accepted));
    }
  });
});
