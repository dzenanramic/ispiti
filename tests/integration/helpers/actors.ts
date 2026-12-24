/** Pozivanje koda „kao“ određeni nastavnik ili anoniman posjetilac. */
import { createSessionToken } from "@/lib/auth";
import { RedirectSignal, requestContext, uniqueIp } from "./next-mocks";
import type { TeacherFixture } from "./fixtures";

/**
 * Izvršava `fn` sa pravim JWT kolačićem nastavnika (ili admina), pa Server
 * Actions i route handleri prolaze kroz stvarni `getSession()`.
 *
 *   await asTeacher(teacher, () => closeSessionAction(session.id));
 */
export async function asTeacher<T>(teacher: TeacherFixture, fn: () => Promise<T>): Promise<T> {
  const token = await createSessionToken({
    id: teacher.id,
    email: teacher.email,
    name: teacher.name,
    role: teacher.role === "admin" ? "admin" : "teacher",
  });
  return requestContext.run(
    {
      cookies: new Map([["ispiti_session", token]]),
      headers: new Headers({ "x-forwarded-for": uniqueIp() }),
    },
    fn,
  );
}

/**
 * Očekuje da poziv završi sa `redirect()` i vraća odredište. Actions tako
 * prijavljuju i odbijen pristup (`/login`, `/teacher`, ...).
 */
export async function redirectOf(call: Promise<unknown>): Promise<string> {
  try {
    await call;
  } catch (error) {
    if (error instanceof RedirectSignal) return error.url;
    throw error;
  }
  throw new Error("Očekivan je redirect, a poziv je završio bez njega.");
}

/** `formData({ classId, quizId })` za actions koje primaju FormData. */
export function formData(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}
