/** Pozivanje Route Handlera direktno, bez servera. */
import { randomUUID } from "node:crypto";
import { NextRequest, type NextResponse } from "next/server";
import * as attemptRoute from "@/app/api/attempt/[token]/route";
import * as answerRoute from "@/app/api/attempt/[token]/answer/route";
import * as leaveRoute from "@/app/api/attempt/[token]/leave/route";
import * as submitRoute from "@/app/api/attempt/[token]/submit/route";
import * as exportRoute from "@/app/api/classes/[id]/export/route";
import * as joinRoute from "@/app/api/join/[code]/route";
import * as liveRoute from "@/app/api/sessions/[id]/live/route";
import type { AnswerValue } from "@/db/schema";
import { DEVICE_COOKIE } from "@/lib/student-devices";
import type { QuestionFixture } from "./fixtures";
import { uniqueIp } from "./next-mocks";

type Handler<P> = (
  request: NextRequest,
  context: { params: Promise<P> },
) => Promise<Response | NextResponse>;

export type CallOptions = {
  method?: "GET" | "POST";
  /** Šalje se kao JSON. */
  body?: unknown;
  cookies?: Record<string, string>;
  headers?: Record<string, string>;
  /** Putanja sa query stringom; važna samo ako je handler čita. */
  path?: string;
  /**
   * `x-forwarded-for`. Podrazumijevano nova adresa po pozivu, pa limiti po IP-u
   * ne smetaju; za test limita prosljeđuj istu vrijednost.
   */
  ip?: string;
};

export type RouteResult<T> = { status: number; body: T; response: Response };

/**
 * Osnovni poziv bilo kojeg handlera. Route handleri koji traže prijavljenog
 * nastavnika čitaju `cookies()`, pa ih omotaj u `asTeacher`.
 * Napomena: brojači limita žive u modulu i važe do kraja test fajla.
 */
export async function callRoute<P, T = Record<string, unknown>>(
  handler: Handler<P>,
  params: P,
  { method = "GET", body, cookies = {}, headers = {}, path = "/", ip }: CallOptions = {},
): Promise<RouteResult<T>> {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  const request = new NextRequest(new URL(path, "http://localhost:3000"), {
    method,
    headers: {
      "x-forwarded-for": ip ?? uniqueIp(),
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await handler(request, { params: Promise.resolve(params) });
  const isJson = response.headers.get("content-type")?.includes("application/json");
  return {
    status: response.status,
    body: (isJson ? await response.json() : await response.text()) as T,
    response,
  };
}

type StudentOptions = Pick<CallOptions, "ip"> & { deviceToken?: string };

function deviceCookie(deviceToken?: string): Record<string, string> {
  return deviceToken ? { [DEVICE_COOKIE]: deviceToken } : {};
}

/** `GET /api/join/[code]` — spisak imena i stanje sesije. */
export function roster(code: string, { deviceToken, ip }: StudentOptions = {}) {
  return callRoute(joinRoute.GET, { code }, { cookies: deviceCookie(deviceToken), ip });
}

/**
 * `POST /api/join/[code]`. Bez `deviceToken` glumi novi telefon; vraća i
 * upotrijebljeni token uređaja, a `body.token` je token pokušaja.
 */
export async function join(
  code: string,
  studentId: string,
  { deviceToken = randomUUID(), ip }: StudentOptions = {},
) {
  const result = await callRoute<{ code: string }, { token?: string; error?: string }>(
    joinRoute.POST,
    { code },
    { method: "POST", body: { studentId }, cookies: deviceCookie(deviceToken), ip },
  );
  return { ...result, deviceToken };
}

export function getAttempt(token: string) {
  return callRoute(attemptRoute.GET, { token });
}

export function answer(token: string, questionId: string, value: AnswerValue | string) {
  // `indices` kao i pravi klijent; kod povezivanja `value` su PRIKAZANI indeksi.
  const body = { questionId, value, indices: "displayed" };
  return callRoute(answerRoute.POST, { token }, { method: "POST", body });
}

/**
 * Odgovor zadan u izvornim indeksima (kao u bazi) pretvara u ono što bi poslao
 * telefon: za povezivanje traži tekst desne stavke u prikazanoj koloni. Ostali
 * tipovi ostaju isti. Test mora biti aktivan i nepredan.
 */
export async function asShown(
  token: string,
  question: QuestionFixture,
  value: AnswerValue,
): Promise<AnswerValue> {
  if (question.type !== "matching" || !Array.isArray(value)) return value;
  const { body } = await getAttempt(token);
  const { right } = (body.questions as { id: string; right: string[] }[]).find(
    (row) => row.id === question.id,
  )!;
  return value.map((index) => {
    if (index < 0) return -1;
    const shown = right.indexOf(question.pairs[index].right);
    if (shown < 0) throw new Error("Desna stavka nije u prikazanoj koloni.");
    return shown;
  });
}

export function submit(token: string, reason?: "student" | "time" | "left") {
  return callRoute(submitRoute.POST, { token }, { method: "POST", body: { reason } });
}

export function leave(token: string) {
  return callRoute(leaveRoute.POST, { token }, { method: "POST" });
}

/** `GET /api/sessions/[id]/live` — pozovi unutar `asTeacher`. */
export function live(sessionId: string) {
  return callRoute(liveRoute.GET, { id: sessionId });
}

/** CSV izvoz odjeljenja (`body` je tekst) — pozovi unutar `asTeacher`. */
export function exportClass(classId: string) {
  return callRoute<{ id: string }, string>(exportRoute.GET, { id: classId });
}
