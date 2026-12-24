import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveQuizAction } from "@/app/actions/quizzes";
import { db } from "@/db";
import { answers, questions, quizzes } from "@/db/schema";
import { generateQuizFromText } from "@/lib/ai-quiz";
import {
  MAX_LESSON_LENGTH,
  MAX_OPTION_LENGTH,
  MAX_OPTIONS,
  MAX_PAIR_SIDE_LENGTH,
  MAX_PAIRS,
  MAX_PROMPT_LENGTH,
  MAX_QUESTIONS,
  MAX_TITLE_LENGTH,
} from "@/lib/quiz-limits";
import type { QuestionInput, QuizSaveInput } from "@/lib/types";
import {
  answer,
  asShown,
  asTeacher,
  createClass,
  createSession,
  createStudents,
  createTeacher,
  join,
  resetDb,
  submit,
} from "./helpers";

beforeEach(resetDb);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup() {
  const teacher = await createTeacher();
  const cls = await createClass(teacher);
  const save = (input: Partial<QuizSaveInput> & { questions: QuestionInput[] }) =>
    asTeacher(teacher, () =>
      saveQuizAction({ classId: cls.id, title: "Kviz", lesson: "", ...input }),
    );
  return { teacher, cls, save };
}

/** Tekst tačno zadate dužine, različit za svaki `seed`; arapski znak = 2 bajta. */
const text = (seed: string, length: number) => `${seed} `.padEnd(length, "ب");

const words = (seed: string) =>
  Array.from({ length: MAX_OPTIONS }, (_, i) => text(`${seed}-${i}`, MAX_OPTION_LENGTH));

/** Najveće pitanje: sve granice dostignute, tipovi se smjenjuju. */
function maxQuestion(index: number) {
  const blanks = " _____".repeat(MAX_OPTIONS);
  const prompt = text(`P${index}`, MAX_PROMPT_LENGTH - blanks.length) + blanks;
  switch (index % 3) {
    case 0:
      return {
        type: "cloze_multi",
        prompt,
        options: words(`r${index}`),
        correct: Array.from({ length: MAX_OPTIONS }, (_, i) => i),
      };
    case 1:
      return {
        type: "single",
        prompt: text(`P${index}`, MAX_PROMPT_LENGTH),
        options: words(`o${index}`),
        correct: MAX_OPTIONS - 1,
      };
    default:
      return {
        type: "matching",
        prompt: text(`P${index}`, MAX_PROMPT_LENGTH),
        correct: true,
        pairs: Array.from({ length: MAX_PAIRS }, (_, i) => ({
          left: text(`l${i}`, MAX_PAIR_SIDE_LENGTH),
          right: text(`d${i}`, MAX_PAIR_SIDE_LENGTH),
        })),
      };
  }
}

async function aiDraft(content: unknown) {
  vi.stubEnv("DEEPSEEK_API_KEY", "test");
  vi.stubEnv("DEEPSEEK_BASE_URL", "http://ai.invalid");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] }),
    ),
  );
  const result = await generateQuizFromText("Dovoljno dug tekst dokumenta.", "test");
  vi.unstubAllGlobals();
  if (!result.ok) throw new Error(result.error);
  return result.draft;
}

describe("AI predlog najveće veličine", () => {
  it("se sačuva, a test s njim radi do predaje", async () => {
    const draft = await aiDraft({
      title: text("Naslov", MAX_TITLE_LENGTH),
      lesson: text("Lekcija", MAX_LESSON_LENGTH),
      questions: Array.from({ length: MAX_QUESTIONS }, (_, i) => maxQuestion(i)),
    });
    expect(draft.questions).toHaveLength(MAX_QUESTIONS);

    // Server Action prima najviše 4 MB (next.config.ts).
    expect(Buffer.byteLength(JSON.stringify(draft))).toBeLessThan(1024 * 1024);

    const { teacher, cls, save } = await setup();
    const result = await save(draft);
    if (!result.ok) throw new Error(result.error);

    const rows = await db
      .select()
      .from(questions)
      .where(eq(questions.quizId, result.id))
      .orderBy(questions.position);
    expect(rows).toHaveLength(MAX_QUESTIONS);

    const [student] = await createStudents(cls, 1);
    const [quiz] = await db.select().from(quizzes).where(eq(quizzes.id, result.id));
    const session = await createSession(
      { ...quiz!, questions: rows, byType: {} as never },
      { ...cls, teacherId: teacher.id },
      "active",
    );
    const { body } = await join(session.code, student!.id);

    // Puni niz za praznine i za parove prolazi granicu rute.
    for (const row of rows.slice(0, 3)) {
      const correct =
        row.type === "matching" ? row.pairs.map((_, i) => i) : (row.correct as number);
      const value = await asShown(body.token!, row, correct);
      expect((await answer(body.token!, row.id, value)).status).toBe(200);
    }
    const tooLong = Array.from({ length: MAX_OPTIONS + 1 }, () => -1);
    expect((await answer(body.token!, rows[0]!.id, tooLong)).status).toBe(400);

    expect((await submit(body.token!)).status).toBe(200);
    const saved = await db.select().from(answers);
    expect(saved.reduce((sum, row) => sum + row.earnedPoints, 0)).toBe(
      rows[0]!.points + rows[1]!.points + rows[2]!.points,
    );
  });
});

const ok: QuestionInput = { type: "single", prompt: "Pitanje?", options: ["a", "b"], correct: 0 };
const many = (count: number) => Array.from({ length: count }, (_, i) => `o${i}`);
const pair = (i: number) => ({ left: `l${i}`, right: `d${i}` });
const matching = (pairs: { left: string; right: string }[]): QuestionInput => ({
  type: "matching",
  prompt: "Poveži parove.",
  options: [],
  correct: true,
  pairs,
});

describe("prekoračena granica", () => {
  it.each<[string, QuestionInput, RegExp]>([
    ["tekst", { ...ok, prompt: "x".repeat(MAX_PROMPT_LENGTH + 1) }, /tekst pitanja je duži/],
    ["kratak tekst", { ...ok, prompt: "ab" }, /tekst pitanja je prekratak/],
    ["opcija", { ...ok, options: ["a", "x".repeat(MAX_OPTION_LENGTH + 1)] }, /opcija je duža/],
    ["broj opcija", { ...ok, options: many(MAX_OPTIONS + 1) }, /najviše opcija po pitanju: 12/],
    [
      "broj praznina",
      {
        ...ok,
        type: "cloze_multi",
        prompt: "_____ ".repeat(MAX_OPTIONS + 1),
        correct: many(MAX_OPTIONS + 1).map((_, i) => i),
      },
      /najviše praznina po pitanju: 12/,
    ],
    [
      "broj parova",
      matching(Array.from({ length: MAX_PAIRS + 1 }, (_, i) => pair(i))),
      /najviše parova za povezivanje: 8/,
    ],
    [
      "stavka para",
      matching([pair(0), { left: "x".repeat(MAX_PAIR_SIDE_LENGTH + 1), right: "d" }]),
      /stavka za povezivanje je duža/,
    ],
    ["neoznačen odgovor", { ...ok, correct: -1 }, /označi tačan odgovor/],
  ])("imenuje pitanje: %s", async (_name, question, message) => {
    const { save } = await setup();
    const result = await save({ questions: [ok, question] });

    expect(result).toEqual({ ok: false, error: expect.stringMatching(/^Pitanje 2: /) });
    expect(result).toEqual({ ok: false, error: expect.stringMatching(message) });
    expect(await db.select().from(quizzes)).toHaveLength(0);
  });

  it.each<[string, Partial<QuizSaveInput>, string]>([
    [
      "broj pitanja",
      { questions: Array.from({ length: MAX_QUESTIONS + 1 }, () => ok) },
      "Kviz može imati najviše 50 pitanja.",
    ],
    ["naziv", { title: "x".repeat(MAX_TITLE_LENGTH + 1) }, "Naziv kviza je duži od 160 znakova."],
    [
      "lekcija",
      { lesson: "x".repeat(MAX_LESSON_LENGTH + 1) },
      "Naziv lekcije je duži od 200 znakova.",
    ],
  ])("kviz: %s", async (_name, input, error) => {
    const { save } = await setup();
    expect(await save({ questions: [ok], ...input })).toEqual({ ok: false, error });
  });
});
