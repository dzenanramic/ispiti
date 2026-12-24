/**
 * Podaci i koraci za scenarije. Svaki scenarij dobija svog nastavnika,
 * odjeljenje, kviz i sesiju, pa mogu raditi istovremeno.
 */
import { strict as assert } from "node:assert";
import bcrypt from "bcryptjs";
import { asc, eq } from "drizzle-orm";
import type { Browser, BrowserContext, Locator, Page, Request } from "playwright";
import { db } from "@/db";
import { answers, attempts, questions, sessions, teachers } from "@/db/schema";
import {
  createClassroom,
  createSession,
  type SessionState,
} from "../integration/helpers/fixtures";

const PASSWORD = "lozinka-za-test";

export const PAIRS = [
  { left: "Austrija", right: "Beč" },
  { left: "Italija", right: "Rim" },
  { left: "Francuska", right: "Pariz" },
  { left: "كِتَابٌ", right: "knjiga" },
  { left: "Olovka", right: "قَلَمٌ" },
];
/** 1 (tf) + 1 (single) + 1 (cloze) + 2 (cloze_multi) + 5 (matching). */
export const MAX_SCORE = 10;

export type Room = Awaited<ReturnType<typeof createRoom>>;

export async function createRoom(state: SessionState) {
  const classroom = await createClassroom(2);
  // Pet parova umjesto dva: izmiješani raspored se gotovo nikad ne poklopi s izvornim.
  await db
    .update(questions)
    .set({ pairs: PAIRS, points: PAIRS.length })
    .where(eq(questions.id, classroom.quiz.byType.matching.id));
  const session = await createSession(classroom.quiz, classroom.cls, state);
  return { ...classroom, session, student: classroom.students[0] };
}

/** Ponavlja provjeru dok ne prođe; za stanje u bazi, koje preglednik ne javlja. */
export async function until(check: () => Promise<void>, timeout = 15_000): Promise<void> {
  const deadline = Date.now() + timeout;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

export async function attemptRows(room: Room) {
  return db.select().from(attempts).where(eq(attempts.sessionId, room.session.id));
}

export async function sessionRow(room: Room) {
  const [row] = await db.select().from(sessions).where(eq(sessions.id, room.session.id));
  return row;
}

export async function answerRows(room: Room) {
  return db
    .select({
      questionId: answers.questionId,
      value: answers.value,
      earnedPoints: answers.earnedPoints,
      position: questions.position,
    })
    .from(answers)
    .innerJoin(questions, eq(answers.questionId, questions.id))
    .innerJoin(attempts, eq(answers.attemptId, attempts.id))
    .where(eq(attempts.sessionId, room.session.id))
    .orderBy(asc(questions.position));
}

export const savedCount = (room: Room, count: number) =>
  until(async () => assert.equal((await answerRows(room)).length, count, "broj odgovora u bazi"));

/** Jedini pokušaj u sobi je predan, s datim razlogom i bodovima. */
export async function assertSubmitted(room: Room, reason: string, score: number) {
  await until(async () => {
    const [attempt, ...rest] = await attemptRows(room);
    assert.equal(rest.length, 0);
    assert.deepEqual(
      { status: attempt.status, reason: attempt.submitReason, score: attempt.score },
      { status: "submitted", reason, score },
    );
  });
}

export async function updateSession(room: Room, values: Partial<typeof sessions.$inferInsert>) {
  await db.update(sessions).set(values).where(eq(sessions.id, room.session.id));
}

export type Run = {
  browser: Browser;
  baseUrl: string;
  contexts: BrowserContext[];
  pages: Page[];
  pageErrors: string[];
};

export async function newPage(run: Run, viewport: { width: number; height: number }) {
  const context = await run.browser.newContext({ viewport, baseURL: run.baseUrl });
  context.setDefaultTimeout(15_000);
  run.contexts.push(context);
  const page = await context.newPage();
  run.pages.push(page);
  page.on("pageerror", (error) => run.pageErrors.push(error.message));
  return { context, page };
}

export const heading = (page: Page, name: string) => page.getByRole("heading", { name });

export type Student = {
  context: BrowserContext;
  page: Page;
  /** Zahtjevi za predaju koje je stranica poslala. */
  submits: Request[];
  /** Sakrij / vrati stranicu, kao kad učenik pređe u drugu aplikaciju. */
  setHidden: (hidden: boolean) => Promise<void>;
};

/** Učenik bira ime na telefonu i potvrdi ga. */
export async function join(run: Run, room: Room): Promise<Student> {
  const { context, page } = await newPage(run, { width: 390, height: 844 });
  // Headless Chrome sam ne mijenja `visibilityState`, pa ga test zadaje.
  // Kod za stranicu je tekst: tsx bi u funkcije ubacio pomoćnik koji tamo ne postoji.
  await context.addInitScript(`
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => (window.__hidden ? "hidden" : "visible"),
    });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => Boolean(window.__hidden),
    });
  `);

  const submits: Request[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/submit")) submits.push(request);
  });

  await page.goto(`/j/${room.session.code}`);
  await page.getByRole("button", { name: room.student.name }).click();
  await page.getByRole("button", { name: "To sam ja" }).click();
  if (room.session.status === "lobby") await heading(page, "Sačekaj početak").waitFor();
  else await submitButton(page).waitFor();

  const setHidden = async (hidden: boolean) => {
    await page.evaluate(
      `window.__hidden = ${hidden}; document.dispatchEvent(new Event("visibilitychange"));`,
    );
  };

  return { context, page, submits, setHidden };
}

/** Nastavnik prijavljen na konzoli svoje sesije. */
export async function openConsole(run: Run, room: Room): Promise<Page> {
  await db
    .update(teachers)
    .set({ passwordHash: await bcrypt.hash(PASSWORD, 4) })
    .where(eq(teachers.id, room.teacher.id));

  const { page } = await newPage(run, { width: 1280, height: 900 });
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto("/login");
  await page.locator("#email").fill(room.teacher.email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Prijavi se" }).click();
  await page.waitForURL("**/teacher");
  await page.goto(`/teacher/sessions/${room.session.id}`);
  return page;
}

export const submitButton = (page: Page) => page.getByRole("button", { name: "Predaj test" });
export const confirmDialog = (page: Page) => page.getByRole("dialog", { name: "Predati test?" });

export async function openConfirm(page: Page) {
  await submitButton(page).click();
  await confirmDialog(page).waitFor();
}

/** Predaja sa neodgovorenim pitanjima. */
export async function submitAnyway(page: Page) {
  await openConfirm(page);
  await page.getByRole("button", { name: "Predaj ipak" }).click();
}

const section = (page: Page, label: string): Locator =>
  page.locator("main section").filter({ hasText: label });

const button = (scope: Locator, name: string) => scope.getByRole("button", { name, exact: true });

/** Tačni odgovori, birani po tekstu koji učenik vidi. */
export const answer = {
  tf: (page: Page) => button(section(page, "Tačno / netačno"), "Tačno").click(),
  single: (page: Page) =>
    section(page, "Jedan odgovor").getByRole("button", { name: /4$/ }).click(),
  cloze: (page: Page) => button(section(page, "Dopuni"), "Sarajevo").click(),
  async clozeMulti(page: Page) {
    await button(section(page, "Popuni hadis"), "istoku").click();
    await button(section(page, "Popuni hadis"), "zapadu").click();
  },
  async matching(page: Page) {
    const buttons = section(page, "Poveži parove").locator("button");
    // Od zadnjeg para, da rezultat ne zavisi od automatskog pomjeranja.
    for (const { left, right } of [...PAIRS].reverse()) {
      await buttons.filter({ hasText: left }).click();
      await buttons.filter({ hasText: right }).click();
    }
  },
};

/** Izvorni indeksi svih parova: ono što baza mora imati za tačno povezivanje. */
export async function assertMatchingStored(room: Room) {
  await until(async () => {
    const row = (await answerRows(room)).find(
      (item) => item.questionId === room.quiz.byType.matching.id,
    );
    assert.deepEqual(
      { value: row?.value, earnedPoints: row?.earnedPoints },
      { value: PAIRS.map((_, index) => index), earnedPoints: PAIRS.length },
    );
  });
}
