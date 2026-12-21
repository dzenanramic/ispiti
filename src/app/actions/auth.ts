"use server";

import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { teachers } from "@/db/schema";
import {
  clearSessionCookie,
  createSessionToken,
  setSessionCookie,
  verifyPassword,
} from "@/lib/auth";

export type LoginState = {
  error?: string;
};

// In-memory zaštita od pogađanja lozinke: nakon 5 neuspjelih pokušaja po
// ključu (normalizovan email + IP ako je dostupan) prijava se zaključava
// na 15 minuta. Ograničenje: stanje živi samo u memoriji ove instance
// procesa — resetuje se restartom i ne dijeli između instanci/replika,
// pa za više instanci treba dijeljeni store (npr. Redis/DB). Uprkos tome
// bitno usporava naivno pogađanje s jedne adrese.
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const MAX_TRACKED_KEYS = 1000;

type LoginAttempt = {
  failures: number;
  lockedUntil: number;
  lastSeenAt: number;
};

const loginAttempts = new Map<string, LoginAttempt>();

async function loginAttemptsKey(email: string): Promise<string> {
  let ip: string | null = null;
  try {
    const headerStore = await headers();
    const forwarded = headerStore.get("x-forwarded-for");
    ip = forwarded?.split(",")[0]?.trim() || headerStore.get("x-real-ip")?.trim() || null;
  } catch {
    ip = null;
  }
  return `${email}|${ip ?? ""}`;
}

/** Uklanja istekle zaključane i stare unose da mapa ne raste neograničeno. */
function pruneLoginAttempts(now: number): void {
  for (const [key, attempt] of loginAttempts) {
    const lockExpired = attempt.lockedUntil > 0 && attempt.lockedUntil <= now;
    const stale = now - attempt.lastSeenAt > LOCK_DURATION_MS;
    if (lockExpired || stale) loginAttempts.delete(key);
  }

  // Ako i poslije čišćenja ima previše ključeva, izbacuj najstarije.
  while (loginAttempts.size > MAX_TRACKED_KEYS) {
    let oldestKey: string | null = null;
    let oldestSeenAt = Number.POSITIVE_INFINITY;
    for (const [key, attempt] of loginAttempts) {
      if (attempt.lastSeenAt < oldestSeenAt) {
        oldestSeenAt = attempt.lastSeenAt;
        oldestKey = key;
      }
    }
    if (!oldestKey) break;
    loginAttempts.delete(oldestKey);
  }
}

function isLoginLocked(key: string, now: number): boolean {
  const attempt = loginAttempts.get(key);
  return Boolean(attempt && attempt.lockedUntil > now);
}

function recordFailedLogin(key: string, now: number): void {
  const attempt = loginAttempts.get(key) ?? {
    failures: 0,
    lockedUntil: 0,
    lastSeenAt: now,
  };
  attempt.failures += 1;
  attempt.lastSeenAt = now;
  if (attempt.failures >= MAX_FAILED_ATTEMPTS) {
    attempt.lockedUntil = now + LOCK_DURATION_MS;
  }
  loginAttempts.set(key, attempt);
}

export async function loginAction(
  _previous: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    return { error: "Unesi email i lozinku." };
  }

  const now = Date.now();
  pruneLoginAttempts(now);
  const attemptKey = await loginAttemptsKey(email);

  // Zaključan nalog i pogrešna lozinka vraćaju istu generičku poruku,
  // bez otkrivanja da li nalog postoji ili je samo zaključan.
  if (isLoginLocked(attemptKey, now)) {
    return { error: "Pogrešan email ili lozinka." };
  }

  const [teacher] = await db
    .select()
    .from(teachers)
    .where(eq(teachers.email, email))
    .limit(1);

  if (!teacher || !(await verifyPassword(password, teacher.passwordHash))) {
    recordFailedLogin(attemptKey, now);
    return { error: "Pogrešan email ili lozinka." };
  }

  loginAttempts.delete(attemptKey);

  const token = await createSessionToken({
    id: teacher.id,
    email: teacher.email,
    name: teacher.name,
    role: teacher.role === "admin" ? "admin" : "teacher",
  });
  await setSessionCookie(token);
  redirect("/teacher");
}

export async function logoutAction(): Promise<void> {
  await clearSessionCookie();
  redirect("/login");
}
