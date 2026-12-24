import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { closeSessionAction, startSessionAction } from "@/app/actions/sessions";
import { db } from "@/db";
import { sessions } from "@/db/schema";
import {
  asTeacher,
  createClassroom,
  createSession,
  getAttempt,
  join,
  resetDb,
  roster,
  submit,
} from "./helpers";

beforeEach(resetDb);

describe("spisak razreda i zatvoren test", () => {
  it("zatvoren kod ne vraća imena ni vezu uređaja, ni jednom telefonu", async () => {
    const { teacher, cls, students, quiz } = await createClassroom();
    // Prvi test veže telefon drugog učenika; u zatvorenom testu on nije učestvovao.
    const earlier = await createSession(quiz, cls, "lobby");
    const absent = await join(earlier.code, students[1].id);
    await asTeacher(teacher, () => closeSessionAction(earlier.id));

    const session = await createSession(quiz, cls, "lobby");
    const taker = await join(session.code, students[0].id);
    await asTeacher(teacher, () => startSessionAction(session.id));
    await asTeacher(teacher, () => closeSessionAction(session.id));

    for (const deviceToken of [undefined, absent.deviceToken, taker.deviceToken]) {
      const { status, body } = await roster(session.code, { deviceToken });

      expect(status).toBe(200);
      expect(body).toMatchObject({ students: [], boundStudentId: null });
      expect(body.session).toMatchObject({ status: "closed", code: session.code });
      const serialized = JSON.stringify(body);
      for (const student of students) expect(serialized).not.toContain(student.name);
      // Tuđi ID-jevi se ne smiju vidjeti; vlastiti je dozvoljen u `me`.
      expect(serialized).not.toContain(students[1].id);
      expect(serialized).not.toContain(students[2].id);
      if (deviceToken !== taker.deviceToken) expect(body.me).toBeNull();
    }
  });

  it("učenik koji je radio test i dalje dobija `me` i predan test", async () => {
    const { teacher, cls, students, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "active");
    const taker = await join(session.code, students[0].id);
    const token = taker.body.token!;
    await submit(token);
    await asTeacher(teacher, () => closeSessionAction(session.id));

    const { body } = await roster(session.code, { deviceToken: taker.deviceToken });

    expect(body.me).toEqual({ token, studentId: students[0].id, status: "submitted" });
    expect((await getAttempt(token)).body.status).toBe("submitted");
  });

  it.each(["lobby", "active", "expired"] as const)(
    "otvorena sesija (%s) vraća spisak, zauzeća i vezu uređaja kao prije",
    async (state) => {
      const { cls, students, quiz } = await createClassroom();
      // `join` ne prima u isteklu sesiju, pa se rok pomjera tek nakon ulaska.
      const session = await createSession(quiz, cls, state === "expired" ? "active" : state);
      const mine = await join(session.code, students[0].id);
      if (state === "expired") {
        await db
          .update(sessions)
          .set({ endsAt: new Date(Date.now() - 60_000) })
          .where(eq(sessions.id, session.id));
      }

      const own = await roster(session.code, { deviceToken: mine.deviceToken });
      expect(own.body).toMatchObject({
        boundStudentId: students[0].id,
        me: { token: mine.body.token, studentId: students[0].id, status: "joined" },
      });
      expect(own.body.students).toEqual(
        students.map((student, index) => ({
          id: student.id,
          name: student.name,
          taken: index === 0,
          boundElsewhere: false,
        })),
      );

      const other = await roster(session.code);
      expect(other.body).toMatchObject({ boundStudentId: null, me: null });
      expect(other.body.students).toMatchObject([
        { taken: true, boundElsewhere: true },
        { taken: false, boundElsewhere: false },
        { taken: false, boundElsewhere: false },
      ]);
    },
  );
});
