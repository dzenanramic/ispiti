import { eq } from "drizzle-orm";
import { beforeEach, expect, it } from "vitest";
import { startQuizSessionAction } from "@/app/actions/sessions";
import { db } from "@/db";
import { sessions } from "@/db/schema";
import { asTeacher, createClassroom, formData, redirectOf, resetDb } from "./helpers";

beforeEach(resetDb);

it.each([
  ["1200", 1200],
  ["2700", 2700],
  ["9999", 2700],
  ["1", 120],
  ["", 300],
  ["abc", 300],
])("trajanje „%s“ otvara test od %i s", async (duration, expected) => {
  const { teacher, cls, quiz } = await createClassroom(1);
  await asTeacher(teacher, () =>
    redirectOf(startQuizSessionAction(formData({ quizId: quiz.id, classId: cls.id, duration }))),
  );
  const [row] = await db.select().from(sessions).where(eq(sessions.quizId, quiz.id));
  expect(row.durationSeconds).toBe(expected);
});
