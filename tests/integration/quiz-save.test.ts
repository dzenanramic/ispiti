import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { saveQuizAction } from "@/app/actions/quizzes";
import { db } from "@/db";
import { questions, quizzes } from "@/db/schema";
import type { QuestionInput } from "@/lib/types";
import { asTeacher, createClass, createTeacher, resetDb } from "./helpers";

beforeEach(resetDb);

async function save(input: QuestionInput[]) {
  const teacher = await createTeacher();
  const cls = await createClass(teacher);
  return asTeacher(teacher, () =>
    saveQuizAction({ classId: cls.id, title: "Kviz", lesson: "", questions: input }),
  );
}

const base = { prompt: "Pitanje _____", options: ["a", "b"], needsReview: true };

describe("saveQuizAction i neriješeni odgovori", () => {
  it.each<[string, QuestionInput]>([
    ["tf", { ...base, type: "tf", options: [], correct: -1 }],
    ["tf s brojem", { ...base, type: "tf", options: [], correct: 0 }],
    ["single", { ...base, type: "single", correct: -1 }],
    ["cloze", { ...base, type: "cloze", correct: -1 }],
    [
      "cloze_multi",
      { ...base, type: "cloze_multi", prompt: "Jedan _____ i dva _____", correct: [0, -1] },
    ],
  ])("odbija %s", async (_name, question) => {
    const result = await save([question]);

    expect(result).toEqual({ ok: false, error: expect.stringMatching(/odgovor|Tačno/) });
    expect(await db.select().from(quizzes)).toHaveLength(0);
  });

  it("čuva označeno pitanje s odgovorom, bez oznake", async () => {
    const result = await save([{ ...base, type: "single", correct: 1 }]);
    if (!result.ok) throw new Error(result.error);

    const [row] = await db.select().from(questions).where(eq(questions.quizId, result.id));
    expect(row.correct).toBe(1);
    expect(row).not.toHaveProperty("needsReview");
  });
});
