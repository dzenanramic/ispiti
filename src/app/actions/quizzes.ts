"use server";

import { randomInt } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import {
  classes,
  questions,
  quizzes,
  sessions,
  type CorrectValue,
  type QuestionType,
} from "@/db/schema";
import { MAX_DURATION_SECONDS, MIN_DURATION_SECONDS } from "@/lib/durations";
import { requireUser } from "@/lib/guard";
import { countBlanks } from "@/lib/parse-questions";
import {
  MAX_LESSON_LENGTH,
  MAX_OPTION_LENGTH,
  MAX_OPTIONS,
  MAX_PAIR_SIDE_LENGTH,
  MAX_PAIRS,
  MAX_POINTS,
  MAX_PROMPT_LENGTH,
  MAX_QUESTIONS,
  MAX_TEXT_ANSWER_LENGTH,
  MAX_TITLE_LENGTH,
} from "@/lib/quiz-limits";
import { createLobbySession } from "@/lib/session-create";
import type { QuizSaveInput, QuestionPair } from "@/lib/types";

// Poruke uz pitanje počinju malim slovom: `issueMessage` ispred dodaje „Pitanje N:".
const UNRESOLVED_ERROR = "označi tačan odgovor.";

const pairSide = z
  .string()
  .trim()
  .max(
    MAX_PAIR_SIDE_LENGTH,
    `stavka za povezivanje je duža od ${MAX_PAIR_SIDE_LENGTH} znakova.`,
  );

const POINTS_ERROR = `bodovi moraju biti cijeli broj od 1 do ${MAX_POINTS}.`;

const questionSchema = z.object({
  type: z.enum(["tf", "single", "cloze", "cloze_multi", "matching", "ordering", "text"]),
  prompt: z
    .string()
    .trim()
    .min(3, "tekst pitanja je prekratak.")
    .max(MAX_PROMPT_LENGTH, `tekst pitanja je duži od ${MAX_PROMPT_LENGTH} znakova.`),
  options: z
    .array(
      z
        .string()
        .trim()
        .min(1, "popuni sve opcije ili obriši praznu.")
        .max(MAX_OPTION_LENGTH, `opcija je duža od ${MAX_OPTION_LENGTH} znakova.`),
    )
    // Isto što dozvoljavaju editor i AI uvoz: banka riječi za hadis mora moći
    // da se sačuva bez ručnog skraćivanja.
    .max(MAX_OPTIONS, `najviše opcija po pitanju: ${MAX_OPTIONS}.`),
  // -1 (neriješen odgovor iz AI uvoza) se odbija; `needsReview` se odbacuje.
  correct: z.union([
    z.boolean(),
    z.number().int().min(0, UNRESOLVED_ERROR),
    // Broj praznina provjerava `cleanQuestions`: greška `.max()` unutar unije
    // postaje samo „Invalid input".
    z.array(z.number().int().min(0, UNRESOLVED_ERROR)),
    // Samo za `text` (uzorni odgovor); vidi `superRefine` ispod.
    z.string(),
  ]),
  points: z.number({ error: POINTS_ERROR }).optional(),
  pairs: z
    .array(z.object({ left: pairSide, right: pairSide }))
    .max(MAX_PAIRS, `najviše parova za povezivanje: ${MAX_PAIRS}.`)
    .optional(),
}).superRefine((question, ctx) => {
  if (question.type !== "text" && typeof question.correct === "string") {
    ctx.addIssue({ code: "custom", path: ["correct"], message: UNRESOLVED_ERROR });
  }
});

const quizSchema = z.object({
  id: z.string().uuid().optional(),
  classId: z.string().uuid("Izaberi razred kojem pripada kviz."),
  title: z
    .string()
    .trim()
    .min(3, "Naziv kviza je prekratak.")
    .max(MAX_TITLE_LENGTH, `Naziv kviza je duži od ${MAX_TITLE_LENGTH} znakova.`),
  lesson: z
    .string()
    .trim()
    .max(MAX_LESSON_LENGTH, `Naziv lekcije je duži od ${MAX_LESSON_LENGTH} znakova.`),
  questions: z
    .array(questionSchema)
    .min(1, "Dodaj najmanje jedno pitanje.")
    .max(MAX_QUESTIONS, `Kviz može imati najviše ${MAX_QUESTIONS} pitanja.`),
  start: z.boolean().optional(),
  durationSeconds: z.number().int().min(MIN_DURATION_SECONDS).max(MAX_DURATION_SECONDS).optional(),
});

/** Prva greška šeme; ako je unutar pitanja, imenuje ga. */
function issueMessage(issue: z.core.$ZodIssue | undefined): string {
  if (!issue) return "Neispravan unos.";
  const [field, index] = issue.path;
  if (field === "questions" && typeof index === "number") {
    return `Pitanje ${index + 1}: ${issue.message}`;
  }
  return issue.message;
}

export type SaveQuizResult =
  | { ok: true; id: string; sessionId?: string; sessionError?: string }
  | { ok: false; error: string };

type CleanQuestion = {
  type: QuestionType;
  prompt: string;
  options: string[];
  correct: CorrectValue;
  pairs: QuestionPair[];
  points: number;
};

/**
 * Ukupni bodovi pitanja. Bez vrijednosti je to 1 po dijelu; zadani moraju biti
 * cijeli broj u granicama i djeljivi brojem dijelova.
 */
function resolvePoints(
  points: number | undefined,
  parts: number,
  partsName = "",
): { points: number } | { error: string } {
  if (points === undefined) return { points: parts };
  if (!Number.isInteger(points) || points < 1 || points > MAX_POINTS) {
    return { error: POINTS_ERROR };
  }
  if (points % parts !== 0) {
    return { error: `bodovi (${points}) moraju biti djeljivi brojem ${partsName} (${parts}).` };
  }
  return { points };
}

/**
 * Miješa stavke za redanje (Fisher-Yates sa kriptografskim izvorom). Ulaz je u
 * tačnom redoslijedu; `correct[i]` je mjesto i-te stavke u izmiješanom nizu.
 * Raspored jednak tačnom se odbacuje, osim kod dvije stavke: tamo bi uvijek
 * ostala samo zamjena, pa bi učenik unaprijed znao odgovor.
 */
function shuffleOrdering(items: string[]): { options: string[]; correct: number[] } {
  const order = items.map((_, index) => index);
  do {
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
  } while (order.length > 2 && order.every((item, index) => item === index));

  return {
    options: order.map((item) => items[item]),
    correct: items.map((_, index) => order.indexOf(index)),
  };
}

function cleanQuestions(input: QuizSaveInput["questions"]): {
  questions: CleanQuestion[];
  error?: string;
} {
  const cleaned: CleanQuestion[] = [];

  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    const label = `Pitanje ${index + 1}`;
    const prompt = raw.prompt.trim();

    if (!prompt) return { questions: [], error: `${label}: tekst je obavezan.` };

    if (raw.type === "tf") {
      if (typeof raw.correct !== "boolean") {
        return { questions: [], error: `${label}: izaberi Tačno ili Netačno.` };
      }
      const scored = resolvePoints(raw.points, 1);
      if ("error" in scored) return { questions: [], error: `${label}: ${scored.error}` };
      cleaned.push({
        type: "tf",
        prompt,
        options: [],
        correct: raw.correct,
        pairs: [],
        points: scored.points,
      });
      continue;
    }

    if (raw.type === "text") {
      const model = typeof raw.correct === "string" ? raw.correct.trim() : null;
      if (model === null) {
        return { questions: [], error: `${label}: uzorni odgovor mora biti tekst.` };
      }
      if (model.length > MAX_TEXT_ANSWER_LENGTH) {
        return {
          questions: [],
          error: `${label}: uzorni odgovor je duži od ${MAX_TEXT_ANSWER_LENGTH} znakova.`,
        };
      }
      const scored = resolvePoints(raw.points, 1);
      if ("error" in scored) return { questions: [], error: `${label}: ${scored.error}` };
      cleaned.push({
        type: "text",
        prompt,
        options: [],
        correct: model,
        pairs: [],
        points: scored.points,
      });
      continue;
    }

    if (raw.type === "matching") {
      const pairs = (raw.pairs ?? []).map((pair) => ({
        left: pair.left.trim(),
        right: pair.right.trim(),
      }));
      if (pairs.length < 2) {
        return { questions: [], error: `${label}: povezivanje traži najmanje dva para.` };
      }
      if (pairs.some((pair) => !pair.left || !pair.right)) {
        return { questions: [], error: `${label}: popuni obje strane svakog para.` };
      }
      const lefts = new Set(pairs.map((pair) => pair.left.toLocaleLowerCase("bs")));
      if (lefts.size !== pairs.length) {
        return { questions: [], error: `${label}: dvije stavke s lijeve strane su iste.` };
      }
      const rights = new Set(pairs.map((pair) => pair.right.toLocaleLowerCase("bs")));
      if (rights.size !== pairs.length) {
        return { questions: [], error: `${label}: dvije stavke s desne strane su iste.` };
      }
      const scored = resolvePoints(raw.points, pairs.length, "parova");
      if ("error" in scored) return { questions: [], error: `${label}: ${scored.error}` };
      cleaned.push({
        type: "matching",
        prompt,
        options: [],
        correct: true,
        pairs,
        points: scored.points,
      });
      continue;
    }

    const options = raw.options.map((option) => option.trim()).filter(Boolean);
    if (options.length < 2) {
      return { questions: [], error: `${label}: potrebne su najmanje dvije opcije.` };
    }
    const unique = new Set(options.map((option) => option.toLocaleLowerCase("bs")));
    if (unique.size !== options.length) {
      return { questions: [], error: `${label}: opcije se ponavljaju.` };
    }

    if (raw.type === "ordering") {
      if (options.length > MAX_OPTIONS) {
        return { questions: [], error: `${label}: najviše stavki po pitanju: ${MAX_OPTIONS}.` };
      }
      const correct = Array.isArray(raw.correct) ? raw.correct : [];
      const isPermutation =
        correct.length === options.length &&
        new Set(correct).size === options.length &&
        correct.every((value) => Number.isInteger(value) && value >= 0 && value < options.length);
      if (!isPermutation) {
        return { questions: [], error: `${label}: neispravan redoslijed stavki.` };
      }
      const scored = resolvePoints(raw.points, options.length, "stavki");
      if ("error" in scored) return { questions: [], error: `${label}: ${scored.error}` };
      cleaned.push({
        type: "ordering",
        prompt,
        ...shuffleOrdering(correct.map((index) => options[index])),
        pairs: [],
        points: scored.points,
      });
      continue;
    }

    if (raw.type === "cloze_multi") {
      const blanks = countBlanks(prompt);
      if (blanks < 2) {
        return {
          questions: [],
          error: `${label}: tekst hadisa treba najmanje dvije praznine (_____).`,
        };
      }
      if (blanks > MAX_OPTIONS) {
        return { questions: [], error: `${label}: najviše praznina po pitanju: ${MAX_OPTIONS}.` };
      }
      if (!Array.isArray(raw.correct)) {
        return { questions: [], error: `${label}: nedostaje tačna riječ za praznine.` };
      }
      if (raw.correct.length !== blanks) {
        return {
          questions: [],
          error: `${label}: ima ${blanks} praznina, a ${raw.correct.length} odgovora.`,
        };
      }
      if (raw.correct.some((value) => value < 0 || value >= options.length)) {
        return { questions: [], error: `${label}: tačan odgovor nije među riječima.` };
      }
      if (new Set(raw.correct).size !== raw.correct.length) {
        return {
          questions: [],
          error: `${label}: ista riječ je tačna za dvije praznine.`,
        };
      }
      const scored = resolvePoints(raw.points, blanks, "praznina");
      if ("error" in scored) return { questions: [], error: `${label}: ${scored.error}` };
      cleaned.push({
        type: "cloze_multi",
        prompt,
        options,
        correct: [...raw.correct],
        pairs: [],
        points: scored.points,
      });
      continue;
    }

    if (typeof raw.correct !== "number" || !Number.isInteger(raw.correct)) {
      return { questions: [], error: `${label}: označi tačan odgovor.` };
    }
    if (raw.correct < 0 || raw.correct >= options.length) {
      return { questions: [], error: `${label}: tačan odgovor nije među opcijama.` };
    }

    const scored = resolvePoints(raw.points, 1);
    if ("error" in scored) return { questions: [], error: `${label}: ${scored.error}` };
    cleaned.push({
      type: raw.type,
      prompt,
      options,
      correct: raw.correct,
      pairs: [],
      points: scored.points,
    });
  }

  return { questions: cleaned };
}

export async function saveQuizAction(input: QuizSaveInput): Promise<SaveQuizResult> {
  const user = await requireUser();
  const parsed = quizSchema.safeParse(input);

  if (!parsed.success) {
    return { ok: false, error: issueMessage(parsed.error.issues[0]) };
  }

  const data = parsed.data;
  const { questions: cleaned, error } = cleanQuestions(data.questions);
  if (error) return { ok: false, error };

  const [cls] = await db
    .select({ id: classes.id, teacherId: classes.teacherId })
    .from(classes)
    .where(eq(classes.id, data.classId))
    .limit(1);

  if (!cls) return { ok: false, error: "Izabrano odjeljenje ne postoji." };
  if (user.role !== "admin" && cls.teacherId !== user.id) {
    return { ok: false, error: "Nemaš pristup izabranom odjeljenju." };
  }

  // Ako se test odmah otvara, provjeri zauzetost razreda prije nego što
  // sačuvamo kviz — da ne ostane sačuvan kviz bez otvorenog testa.
  if (data.start) {
    const [open] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.classId, cls.id),
          inArray(sessions.status, ["lobby", "active"]),
        ),
      )
      .limit(1);

    if (open) {
      return {
        ok: false,
        error:
          "U ovom odjeljenju je već otvoren test. Zatvori ga prije nego što otvoriš novi.",
      };
    }
  }

  if (data.id) {
    const [existing] = await db
      .select()
      .from(quizzes)
      .where(eq(quizzes.id, data.id))
      .limit(1);

    if (!existing) return { ok: false, error: "Kviz ne postoji." };
    if (user.role !== "admin" && existing.teacherId !== user.id) {
      return { ok: false, error: "Nemaš pristup ovom kvizu." };
    }

    const [used] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.quizId, data.id))
      .limit(1);

    if (used) {
      return {
        ok: false,
        error:
          "Kviz je već korišten u testu i ne može se mijenjati. Duplikuj ga i izmijeni kopiju.",
      };
    }

    await db.transaction(async (tx) => {
      await tx
        .update(quizzes)
        .set({
          title: data.title,
          lesson: data.lesson,
          classId: cls.id,
          updatedAt: new Date(),
        })
        .where(eq(quizzes.id, data.id!));
      await tx.delete(questions).where(eq(questions.quizId, data.id!));
      await tx.insert(questions).values(
        cleaned.map((question, index) => ({
          quizId: data.id!,
          position: index,
          type: question.type,
          prompt: question.prompt,
          options: question.options,
          correct: question.correct,
          pairs: question.pairs,
          points: question.points,
        })),
      );
    });

    revalidatePath("/teacher/quizzes");
    revalidatePath(`/teacher/quizzes/${data.id}`);
    revalidatePath(`/teacher/classes/${cls.id}`);

    if (data.start) {
      const session = await createLobbySession({
        user,
        classId: cls.id,
        quizId: data.id,
        durationSeconds: data.durationSeconds,
      });
      if (!session.ok) {
        return { ok: true, id: data.id, sessionError: session.error };
      }
      return { ok: true, id: data.id, sessionId: session.sessionId };
    }

    return { ok: true, id: data.id };
  }

  const quizId = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(quizzes)
      .values({
        teacherId: user.id,
        classId: cls.id,
        title: data.title,
        lesson: data.lesson,
      })
      .returning();

    await tx.insert(questions).values(
      cleaned.map((question, index) => ({
        quizId: created.id,
        position: index,
        type: question.type,
        prompt: question.prompt,
        options: question.options,
        correct: question.correct,
        pairs: question.pairs,
        points: question.points,
      })),
    );

    return created.id;
  });

  revalidatePath("/teacher/quizzes");
  revalidatePath(`/teacher/classes/${cls.id}`);

  if (data.start) {
    const session = await createLobbySession({
      user,
      classId: cls.id,
      quizId,
      durationSeconds: data.durationSeconds,
    });
    if (!session.ok) {
      return { ok: true, id: quizId, sessionError: session.error };
    }
    return { ok: true, id: quizId, sessionId: session.sessionId };
  }

  return { ok: true, id: quizId };
}

export async function duplicateQuizAction(quizId: string): Promise<void> {
  const user = await requireUser();
  const [quiz] = await db.select().from(quizzes).where(eq(quizzes.id, quizId)).limit(1);
  if (!quiz) redirect("/teacher/quizzes");
  if (user.role !== "admin" && quiz.teacherId !== user.id) redirect("/teacher/quizzes");

  const quizQuestions = await db
    .select()
    .from(questions)
    .where(eq(questions.quizId, quizId))
    .orderBy(questions.position);

  const newId = await db.transaction(async (tx) => {
    const [copy] = await tx
      .insert(quizzes)
      .values({
        teacherId: user.id,
        classId: quiz.classId,
        title: `${quiz.title} (kopija)`.slice(0, MAX_TITLE_LENGTH),
        lesson: quiz.lesson,
      })
      .returning();

    if (quizQuestions.length > 0) {
      await tx.insert(questions).values(
        quizQuestions.map((question, index) => ({
          quizId: copy.id,
          position: index,
          type: question.type,
          prompt: question.prompt,
          options: question.options,
          correct: question.correct,
          pairs: question.pairs,
          points: question.points,
        })),
      );
    }

    return copy.id;
  });

  revalidatePath("/teacher/quizzes");
  redirect(`/teacher/quizzes/${newId}`);
}

export async function archiveQuizAction(
  quizId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser();
  const [quiz] = await db.select().from(quizzes).where(eq(quizzes.id, quizId)).limit(1);
  if (!quiz) return { ok: false, error: "Kviz nije pronađen." };
  if (user.role !== "admin" && quiz.teacherId !== user.id) {
    return { ok: false, error: "Nemaš pristup ovom kvizu." };
  }

  const [open] = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.quizId, quizId), inArray(sessions.status, ["lobby", "active"])))
    .limit(1);

  if (open) {
    return {
      ok: false,
      error: "Kviz ima otvorenu sjednicu. Zatvori je prije arhiviranja.",
    };
  }

  await db.update(quizzes).set({ archived: true }).where(eq(quizzes.id, quizId));
  revalidatePath("/teacher/quizzes");
  return { ok: true };
}

export async function restoreQuizAction(quizId: string): Promise<void> {
  const user = await requireUser();
  const [quiz] = await db.select().from(quizzes).where(eq(quizzes.id, quizId)).limit(1);
  if (!quiz) return;
  if (user.role !== "admin" && quiz.teacherId !== user.id) return;

  await db.update(quizzes).set({ archived: false }).where(eq(quizzes.id, quizId));
  revalidatePath("/teacher/quizzes");
}
