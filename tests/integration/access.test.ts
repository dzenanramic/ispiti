import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { saveQuizAction } from "@/app/actions/quizzes";
import {
  closeSessionAction,
  extendSessionAction,
  releaseStudentDeviceAction,
  resetAttemptAction,
  setGradeOverrideAction,
  setJoinLockAction,
  setManualScoreAction,
  startSessionAction,
} from "@/app/actions/sessions";
import { db } from "@/db";
import { attempts, quizzes, sessions } from "@/db/schema";
import {
  asTeacher,
  createAdmin,
  createAttempt,
  createClassroom,
  createSession,
  createTeacher,
  exportClass,
  formData,
  join,
  live,
  redirectOf,
  resetDb,
} from "./helpers";

beforeEach(resetDb);

async function sessionRow(id: string) {
  const [row] = await db.select().from(sessions).where(eq(sessions.id, id));
  return row;
}

const attemptRows = () => db.select().from(attempts).orderBy(attempts.id);

describe("drugi nastavnik", () => {
  it("ne može pokrenuti ni mijenjati tuđu sesiju", async () => {
    const { cls, students, quiz } = await createClassroom();
    const other = await createTeacher();
    const session = await createSession(quiz, cls, "lobby");
    const { id } = session;

    for (const call of [
      () => startSessionAction(id),
      () => closeSessionAction(id),
      () => extendSessionAction(id, 60),
      () => setJoinLockAction(id, true),
      () => setManualScoreAction(id, students[0].id, 3),
    ]) {
      expect(await asTeacher(other, () => redirectOf(call()))).toBe("/teacher");
    }

    expect(await sessionRow(id)).toEqual(session);
    expect(await attemptRows()).toEqual([]);
  });

  it("ne može dirati pokušaje ni vezu uređaja u tuđoj sesiji", async () => {
    const { cls, students, quiz } = await createClassroom();
    const other = await createTeacher();
    const session = await createSession(quiz, cls, "active");
    await join(session.code, students[0].id);
    const submitted = await createAttempt(session, students[1], { status: "submitted" });
    const before = await attemptRows();
    const joined = before.find((row) => row.status === "joined")!;

    await asTeacher(other, () => resetAttemptAction(joined.id));
    for (const call of [
      () => releaseStudentDeviceAction(session.id, students[0].id),
      () =>
        setGradeOverrideAction(
          formData({ sessionId: session.id, attemptId: submitted.id, value: "5" }),
        ),
    ]) {
      expect(await asTeacher(other, () => redirectOf(call()))).toBe("/teacher");
    }

    expect(await attemptRows()).toEqual(before);
    // Veza uređaja je ostala: drugi telefon i dalje ne može uzeti ime.
    expect((await join(session.code, students[0].id)).status).toBe(409);
  });

  it("dobija 403 na živom prikazu i CSV izvozu, a anoniman 401", async () => {
    const { teacher, cls, quiz } = await createClassroom();
    const other = await createTeacher();
    const session = await createSession(quiz, cls, "active");

    expect((await asTeacher(other, () => live(session.id))).status).toBe(403);
    expect((await asTeacher(other, () => exportClass(cls.id))).status).toBe(403);
    expect((await live(session.id)).status).toBe(401);
    expect((await exportClass(cls.id)).status).toBe(401);
    expect((await asTeacher(teacher, () => live(session.id))).status).toBe(200);
    expect((await asTeacher(teacher, () => exportClass(cls.id))).status).toBe(200);
  });

  it("ne može sačuvati kviz u tuđe odjeljenje", async () => {
    const { cls } = await createClassroom();
    const other = await createTeacher();

    const result = await asTeacher(other, () =>
      saveQuizAction({
        classId: cls.id,
        title: "Tuđi kviz",
        lesson: "",
        questions: [{ type: "tf", prompt: "Tačno je.", options: [], correct: true }],
      }),
    );

    expect(result).toEqual({ ok: false, error: "Nemaš pristup izabranom odjeljenju." });
    expect(await db.select().from(quizzes)).toHaveLength(1);
  });
});

describe("prijava i uloge", () => {
  it("anoniman poziv actiona vodi na prijavu", async () => {
    const { cls, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "lobby");

    expect(await redirectOf(startSessionAction(session.id))).toBe("/login");
    expect((await sessionRow(session.id)).status).toBe("lobby");
  });

  it("administrator smije upravljati tuđom sesijom", async () => {
    const { cls, quiz } = await createClassroom();
    const admin = await createAdmin();
    const session = await createSession(quiz, cls, "lobby");

    await asTeacher(admin, () => startSessionAction(session.id));

    expect((await sessionRow(session.id)).status).toBe("active");
  });
});
