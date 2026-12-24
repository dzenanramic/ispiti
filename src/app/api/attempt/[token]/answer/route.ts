import { and, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { answers, attempts, questions, sessions } from "@/db/schema";
import { jsonError } from "@/lib/attempts";
import { earnedPoints, isFullyCorrect } from "@/lib/grading";
import { matchingOrder, toStoredIndices } from "@/lib/matching-key";
import { countBlanks } from "@/lib/parse-questions";
import { MAX_OPTIONS, MAX_PAIRS, MAX_TEXT_ANSWER_LENGTH } from "@/lib/quiz-limits";
import type { AnswerValue } from "@/db/schema";

const bodySchema = z.object({
  questionId: z.string().uuid(),
  value: z.union([
    z.boolean(),
    z.number().int(),
    z.array(z.number().int().min(-1)).max(Math.max(MAX_OPTIONS, MAX_PAIRS)),
    // Samo za `text`. Objekt (sa bodovima) se ne prima.
    z.string().max(MAX_TEXT_ANSWER_LENGTH),
  ]),
  // Povezivanje: oznaka da su indeksi prikazani (izmiješana desna kolona).
  indices: z.literal("displayed").optional(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return jsonError("Neispravan odgovor.");

  // Provjera stanja i upis idu u istoj transakciji: bez zaključanog reda
  // odgovor može proći provjeru pa biti upisan nakon što je test bodovan.
  return db.transaction(async (tx) => {
    // Zaključava se samo pokušaj. Dok ga zatvaranje boduje, ovdje se čeka i
    // nakon toga čita novo stanje reda.
    const [attempt] = await tx
      .select({ id: attempts.id, status: attempts.status, sessionId: attempts.sessionId })
      .from(attempts)
      .where(eq(attempts.token, token))
      .limit(1)
      .for("share");

    if (!attempt) return jsonError("Test nije pronađen.", 404);
    if (attempt.status === "submitted") return jsonError("Test je već predan.", 409);

    // Poseban upit nakon zaključavanja, da vidi i upravo zatvorenu sesiju.
    const [session] = await tx
      .select({
        status: sessions.status,
        endsAt: sessions.endsAt,
        quizId: sessions.quizId,
      })
      .from(sessions)
      .where(eq(sessions.id, attempt.sessionId))
      .limit(1);

    if (!session) return jsonError("Test nije pronađen.", 404);
    if (session.status !== "active") return jsonError("Test nije u toku.", 409);
    if (session.endsAt && session.endsAt.getTime() + 10000 < Date.now()) {
      return jsonError("Vrijeme je isteklo.", 409);
    }

    const [question] = await tx
      .select({
        id: questions.id,
        type: questions.type,
        prompt: questions.prompt,
        options: questions.options,
        correct: questions.correct,
        pairs: questions.pairs,
        points: questions.points,
      })
      .from(questions)
      .where(and(eq(questions.id, parsed.data.questionId), eq(questions.quizId, session.quizId)))
      .limit(1);

    if (!question) return jsonError("Pitanje nije pronađeno.", 404);

    // Vrijednost koja se boduje i upisuje; kod povezivanja se preslikava, a
    // napisan odgovor dobija prazne bodove koje daje samo nastavnik.
    let value: AnswerValue;
    const sent = parsed.data.value;

    if (question.type === "text") {
      if (typeof sent !== "string") return jsonError("Neispravan odgovor.", 400);
      // `jsonb` ne prima NUL ni usamljene surogate.
      const text = sent.replaceAll("\u0000", "").replace(/\p{Surrogate}/gu, "");
      value = { text, points: null };
    } else if (typeof sent === "string") {
      return jsonError("Neispravan odgovor.", 400);
    } else if (question.type === "tf") {
      if (typeof sent !== "boolean") {
        return jsonError("Neispravan odgovor.", 400);
      }
      value = sent;
    } else if (question.type === "matching") {
      // Niz odabira po lijevom paru: vrijednost je prikazani indeks desne
      // stavke ili -1 ako par još nije spojen.
      // Stari klijent je slao izvorne indekse; bez oznake bi bili pogrešno
      // preslikani, pa se odbijaju.
      if (parsed.data.indices !== "displayed") {
        return jsonError("Osvježi stranicu pa ponovo spoji parove.", 409);
      }
      const pairCount = (question.pairs ?? []).length;
      if (!Array.isArray(parsed.data.value)) {
        return jsonError("Neispravan odgovor.", 400);
      }
      if (parsed.data.value.length > pairCount) {
        return jsonError("Neispravan odgovor.", 400);
      }
      if (parsed.data.value.some((index) => index < -1 || index >= pairCount)) {
        return jsonError("Neispravan odgovor.", 400);
      }
      value = toStoredIndices(
        matchingOrder(attempt.id, question.id, pairCount),
        parsed.data.value,
      );
    } else if (question.type === "ordering") {
      // Po mjestu indeks izabrane stavke; -1 je prazno mjesto.
      const count = (question.options ?? []).length;
      if (!Array.isArray(sent) || sent.length > count) {
        return jsonError("Neispravan odgovor.", 400);
      }
      const chosen = sent.filter((index) => index !== -1);
      if (
        sent.some((index) => index < -1 || index >= count) ||
        new Set(chosen).size !== chosen.length
      ) {
        return jsonError("Neispravan odgovor.", 400);
      }
      value = sent;
    } else if (question.type === "cloze_multi") {
      // Niz indeksa, jedan po praznini. -1 znači „praznina još nije popunjena";
      // odgovor se čuva dok učenik radi, ali bodovanje ostaje na serveru.
      const optionCount = (question.options ?? []).length;
      const blanks = countBlanks(question.prompt);
      if (!Array.isArray(parsed.data.value)) {
        return jsonError("Neispravan odgovor.", 400);
      }
      if (parsed.data.value.length > blanks) {
        return jsonError("Neispravan odgovor.", 400);
      }
      if (
        parsed.data.value.some((index) => index < -1 || index >= optionCount)
      ) {
        return jsonError("Neispravan odgovor.", 400);
      }
      value = parsed.data.value;
    } else {
      const count = (question.options ?? []).length;
      if (
        typeof parsed.data.value !== "number" ||
        parsed.data.value < 0 ||
        parsed.data.value >= count
      ) {
        return jsonError("Neispravan odgovor.", 400);
      }
      value = parsed.data.value;
    }

    // `earnedPoints` vraća dijelove za povezivanje i više praznina; ovdje nas
    // zanima samo je li pitanje u cjelini tačno (sve praznine/parovi). Tačan
    // broj bodova upisuje se pri predaji (`finalizeAttempt`).
    const earned = earnedPoints(question, value);
    const isCorrect = isFullyCorrect(question, value);

    await tx
      .insert(answers)
      .values({
        attemptId: attempt.id,
        questionId: question.id,
        value,
        isCorrect,
        earnedPoints: earned,
      })
      .onConflictDoUpdate({
        target: [answers.attemptId, answers.questionId],
        set: {
          value,
          isCorrect,
          earnedPoints: earned,
          updatedAt: new Date(),
        },
      });

    return Response.json({ ok: true });
  });
}
