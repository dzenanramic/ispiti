"use server";

import { and, eq, gt, ne, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import {
  attempts,
  questions,
  sessions,
  studentDevices,
  students,
} from "@/db/schema";
import { generateToken } from "@/lib/codes";
import { clampDuration } from "@/lib/durations";
import { createLobbySession } from "@/lib/session-create";
import { finalizeAttemptTx } from "@/lib/attempts";
import { maxScore } from "@/lib/grading";
import { requireUser } from "@/lib/guard";

function parseDuration(value: FormDataEntryValue | null): number {
  // `Number(null)` i `Number("")` su 0, a to nije izabrano trajanje.
  return clampDuration(value ? Number(value) : Number.NaN);
}

/** Prihvati samo interne putanje (bez `//` i `\`); ostalo pada na podrazuvanu. */
function safeFallbackPath(value: string): string {
  const fallback = "/teacher/quizzes";
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  if (/[\\\u0000-\u0020]/.test(value)) return fallback;
  return value;
}

async function loadOwnedSession(sessionId: string) {
  const user = await requireUser();
  const [session] = await db
    .select()
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  if (!session) redirect("/teacher");
  if (user.role !== "admin" && session.teacherId !== user.id) redirect("/teacher");
  return { user, session };
}

export async function createSessionAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const classId = String(formData.get("classId") ?? "");
  const quizId = String(formData.get("quizId") ?? "");
  const durationSeconds = parseDuration(formData.get("duration"));

  const result = await createLobbySession({
    user,
    classId,
    quizId,
    durationSeconds,
  });

  if (!result.ok) {
    redirect(`/teacher/classes/${classId}?error=${encodeURIComponent(result.error)}`);
  }

  redirect(`/teacher/sessions/${result.sessionId}`);
}

/**
 * Pokreće test iz liste kvizova ili iz editora, bez ponovnog čuvanja kviza.
 * Razred se uzima iz kviza; ako ga kviz još nema, traži se iz forme.
 */
export async function startQuizSessionAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const quizId = String(formData.get("quizId") ?? "");
  const classId = String(formData.get("classId") ?? "");
  const durationSeconds = parseDuration(formData.get("duration"));
  const fallback = safeFallbackPath(String(formData.get("fallback") ?? "/teacher/quizzes"));

  const result = await createLobbySession({
    user,
    classId,
    quizId,
    durationSeconds,
  });

  if (!result.ok) {
    redirect(`${fallback}?error=${encodeURIComponent(result.error)}`);
  }

  redirect(`/teacher/sessions/${result.sessionId}`);
}

export async function startSessionAction(sessionId: string): Promise<void> {
  const { session } = await loadOwnedSession(sessionId);

  const now = new Date();
  const started = await db
    .update(sessions)
    .set({
      status: "active",
      startedAt: now,
      endsAt: new Date(now.getTime() + session.durationSeconds * 1000),
    })
    .where(and(eq(sessions.id, sessionId), eq(sessions.status, "lobby")))
    .returning({ id: sessions.id });

  if (started.length === 0) {
    throw new Error("Sjednica je već pokrenuta.");
  }

  revalidatePath(`/teacher/sessions/${sessionId}`);
}

export async function closeSessionAction(sessionId: string): Promise<void> {
  const { session } = await loadOwnedSession(sessionId);
  if (session.status === "closed") return;

  // Kratak grace period: odgovor koji je u letu (učenik je upravo tapnuo)
  // stigne prije nego što zaključamo sesiju. Bez ovoga se gubi zadnji odgovor.
  await new Promise((resolve) => setTimeout(resolve, 700));

  // Sve u jednoj transakciji: zaključaj svaki pokušaj (isti uslovni upis kao
  // u `finalizeAttempt`) pa zatvori sesiju. Već predani pokušaji ostaju netaknuti.
  // Otkazan test (još u lobiju) se ne boduje: nepredani pokušaji se brišu.
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ status: sessions.status })
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .limit(1)
      // Zaključan red: istovremeno pokretanje čeka kraj ove transakcije.
      .for("update");
    if (!current || current.status === "closed") return;

    if (current.status === "lobby") {
      // Ručno upisani (predani) rezultati ostaju.
      await tx
        .delete(attempts)
        .where(and(eq(attempts.sessionId, sessionId), ne(attempts.status, "submitted")));
    } else {
      const sessionAttempts = await tx
        .select({ id: attempts.id })
        .from(attempts)
        .where(eq(attempts.sessionId, sessionId));

      for (const attempt of sessionAttempts) {
        await finalizeAttemptTx(tx, attempt.id, session.quizId, "closed");
      }
    }

    await tx
      .update(sessions)
      .set({ status: "closed", closedAt: new Date() })
      .where(and(eq(sessions.id, sessionId), ne(sessions.status, "closed")));
  });

  revalidatePath(`/teacher/sessions/${sessionId}`);
  revalidatePath(`/teacher/sessions/${sessionId}/results`);
}

export async function extendSessionAction(
  sessionId: string,
  seconds: number,
): Promise<{ ok: boolean }> {
  const { session } = await loadOwnedSession(sessionId);
  if (session.status !== "active" || !session.endsAt) return { ok: false };
  if (!Number.isFinite(seconds)) return { ok: false };
  const boundedSeconds = Math.min(1800, Math.max(30, Math.round(seconds)));

  const nextEndsAt = new Date(session.endsAt.getTime() + boundedSeconds * 1000);
  // Isteklo vrijeme se ne produžava: učenici su možda već predali. Uslov je u
  // samom upisu, pa klik koji stigne nakon isteka ne mijenja ništa.
  const extended = await db
    .update(sessions)
    .set({ endsAt: nextEndsAt })
    .where(
      and(
        eq(sessions.id, sessionId),
        eq(sessions.status, "active"),
        gt(sessions.endsAt, new Date()),
      ),
    )
    .returning({ id: sessions.id });

  revalidatePath(`/teacher/sessions/${sessionId}`);
  return { ok: extended.length > 0 };
}

export async function setJoinLockAction(
  sessionId: string,
  locked: boolean,
): Promise<void> {
  const { session } = await loadOwnedSession(sessionId);
  if (session.status === "closed") return;

  await db
    .update(sessions)
    .set({ joinLocked: locked })
    .where(eq(sessions.id, sessionId));

  revalidatePath(`/teacher/sessions/${sessionId}`);
}

export async function setManualScoreAction(
  sessionId: string,
  studentId: string,
  score: number,
): Promise<void> {
  const { session } = await loadOwnedSession(sessionId);

  const [student] = await db
    .select({ id: students.id })
    .from(students)
    .where(
      and(
        eq(students.id, studentId),
        eq(students.classId, session.classId),
        eq(students.active, true),
      ),
    )
    .limit(1);

  if (!student) return;

  if (!Number.isInteger(score)) {
    throw new Error("Rezultat mora biti cijeli broj.");
  }

  const quizQuestions = await db
    .select({
      points: questions.points,
      type: questions.type,
      correct: questions.correct,
      pairs: questions.pairs,
    })
    .from(questions)
    .where(eq(questions.quizId, session.quizId));
  const max = maxScore(quizQuestions);
  const value = Math.max(0, Math.min(score, max));

  const [existing] = await db
    .select({ id: attempts.id, status: attempts.status })
    .from(attempts)
    .where(
      and(eq(attempts.sessionId, sessionId), eq(attempts.studentId, studentId)),
    )
    .limit(1);

  // Dok test traje smije se mijenjati rezultat samo već predanog pokušaja.
  if (session.status === "active" && existing?.status !== "submitted") {
    throw new Error("Ne možeš upisati rezultat dok test još traje i učenik nije predao test.");
  }

  if (existing) {
    await db
      .update(attempts)
      .set(
        existing.status === "submitted"
          ? // Ručna promjena predanog rezultata poništava ručnu ocjenu;
            // vrijeme i razlog predaje ostaju netaknuti.
            { score: value, gradeOverride: null }
          : {
              status: "submitted",
              score: value,
              submittedAt: new Date(),
              submitReason: "manual",
              gradeOverride: null,
            },
      )
      .where(eq(attempts.id, existing.id));
  } else {
    await db.insert(attempts).values({
      sessionId,
      studentId,
      deviceToken: `manual-${generateToken()}`,
      token: generateToken(),
      status: "submitted",
      score: value,
      submittedAt: new Date(),
      submitReason: "manual",
    });
  }

  revalidatePath(`/teacher/sessions/${sessionId}`);
  revalidatePath(`/teacher/sessions/${sessionId}/results`);
}

export async function resetAttemptAction(attemptId: string): Promise<void> {
  const user = await requireUser();
  const [row] = await db
    .select({
      id: attempts.id,
      sessionId: attempts.sessionId,
      status: attempts.status,
      teacherId: sessions.teacherId,
    })
    .from(attempts)
    .innerJoin(sessions, eq(attempts.sessionId, sessions.id))
    .where(eq(attempts.id, attemptId))
    .limit(1);

  if (!row) return;
  if (user.role !== "admin" && row.teacherId !== user.id) return;
  // Predan pokušaj je historija — nikad ga ne briši.
  if (row.status === "submitted") return;

  await db
    .delete(attempts)
    .where(and(eq(attempts.id, attemptId), ne(attempts.status, "submitted")));
  revalidatePath(`/teacher/sessions/${row.sessionId}`);
  revalidatePath(`/teacher/sessions/${row.sessionId}/results`);
}

/**
 * Oslobađa uređaj koji je trajno vezan za učenika. Koristi se kad učenik
 * promijeni telefon, obriše podatke preglednika ili izabere pogrešno ime.
 *
 * Dok test traje, briše i pokušaj tog učenika/uređaja u sesiji — inače
 * uređaj ostaje zaključan za staro ime. Kod završenog testa historija ostaje.
 */
export async function releaseStudentDeviceAction(
  sessionId: string,
  studentId: string,
): Promise<void> {
  const { session } = await loadOwnedSession(sessionId);

  const [binding] = await db
    .select({ deviceToken: studentDevices.deviceToken })
    .from(studentDevices)
    .where(
      and(
        eq(studentDevices.classId, session.classId),
        eq(studentDevices.studentId, studentId),
      ),
    )
    .limit(1);

  await db.transaction(async (tx) => {
    await tx
      .delete(studentDevices)
      .where(
        and(
          eq(studentDevices.classId, session.classId),
          eq(studentDevices.studentId, studentId),
        ),
      );

    if (session.status === "closed") return;

    const ownedAttempt = binding
      ? or(
          eq(attempts.studentId, studentId),
          eq(attempts.deviceToken, binding.deviceToken),
        )
      : eq(attempts.studentId, studentId);

    await tx
      .delete(attempts)
      .where(
        and(
          eq(attempts.sessionId, sessionId),
          ownedAttempt,
          // Predani pokušaji (historija) se ovim nikad ne brišu.
          ne(attempts.status, "submitted"),
        ),
      );
  });

  revalidatePath(`/teacher/sessions/${sessionId}`);
  revalidatePath(`/teacher/sessions/${sessionId}/results`);
  revalidatePath(`/teacher/classes/${session.classId}`);
}

/**
 * Ručna ocjena nastavnika za jedan predat pokušaj. Vrijednost "auto" (ili
 * prazno) briše izmjenu i vraća automatsku ocjenu iz procenta.
 */
export async function setGradeOverrideAction(
  formData: FormData,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const sessionId = String(formData.get("sessionId") ?? "");
  const attemptId = String(formData.get("attemptId") ?? "");
  const raw = String(formData.get("value") ?? "auto").trim();
  const { session } = await loadOwnedSession(sessionId);
  if (raw !== "auto" && raw !== "") {
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 5) {
      return { ok: false, error: "Ocjena mora biti broj od 1 do 5 ili automatska." };
    }
  }
  const override =
    raw === "auto" || raw === "" ? null : Number(raw);
  const updated = await db
    .update(attempts)
    .set({ gradeOverride: override })
    .where(and(eq(attempts.id, attemptId), eq(attempts.sessionId, session.id), eq(attempts.status, "submitted")))
    .returning({ id: attempts.id });

  if (updated.length === 0) {
    return { ok: false, error: "Pokušaj nije pronađen ili još nije predan." };
  }

  revalidatePath(`/teacher/sessions/${session.id}/results`);
  revalidatePath(`/teacher/classes/${session.classId}/grades`);
  return { ok: true };
}
