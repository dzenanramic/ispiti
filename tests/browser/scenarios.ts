import { strict as assert } from "node:assert";
import { mkdirSync } from "node:fs";
import { eq } from "drizzle-orm";
import type { Browser } from "playwright";
import { db } from "@/db";
import { sessions } from "@/db/schema";
import {
  MAX_SCORE,
  answer,
  answerRows,
  assertMatchingStored,
  assertSubmitted,
  attemptRows,
  confirmDialog,
  createRoom,
  heading,
  join,
  newPage,
  openConfirm,
  openConsole,
  savedCount,
  sessionRow,
  submitAnyway,
  submitButton,
  until,
  updateSession,
  type Run,
} from "./helpers";

const LOST_TWO = "2 odgovora možda nisu stigla — javi se nastavniku.";

const scenarios: Record<string, (run: Run) => Promise<void>> = {
  async "prijava u lobiju, start i predaja"(run) {
    const room = await createRoom("lobby");
    const { page } = await join(run, room);
    const teacher = await openConsole(run, room);
    await teacher.getByRole("button", { name: "Počni test" }).click();
    await submitButton(page).waitFor();

    await answer.tf(page);
    await answer.single(page);
    await answer.cloze(page);
    await answer.clozeMulti(page);
    await answer.matching(page);
    await page.getByText("5/5 odgovoreno").waitFor();
    await savedCount(room, 5);
    await submitButton(page).click();

    await heading(page, "Test je predan").waitFor();
    await page.getByText("Odgovori su sačuvani.").waitFor();
    await assertSubmitted(room, "student", MAX_SCORE);
  },

  async "povezivanje po vidljivom tekstu nosi sve bodove"(run) {
    const room = await createRoom("active");
    const { page } = await join(run, room);

    await answer.matching(page);
    await page.getByText("5/5 povezano").waitFor();
    await assertMatchingStored(room);
    await submitAnyway(page);

    await heading(page, "Test je predan").waitFor();
    await assertSubmitted(room, "student", 5);
    await assertMatchingStored(room);
  },

  async "reload usred testa predaje sačuvane odgovore"(run) {
    const room = await createRoom("active");
    const { page } = await join(run, room);

    await answer.tf(page);
    await answer.matching(page);
    await assertMatchingStored(room);
    await savedCount(room, 2);
    await page.reload();

    await heading(page, "Test je predan").waitFor();
    await page.getByText("jer si napustio stranicu").waitFor();
    await assertSubmitted(room, "left", 1 + 5);
    assert.ok((await attemptRows(room))[0].leaveCount >= 1, "napuštanje zabilježeno");
  },

  async "napuštanje i povratak"(run) {
    const room = await createRoom("active");
    const { page, submits, setHidden } = await join(run, room);

    await answer.tf(page);
    await savedCount(room, 1);
    await setHidden(true);

    // Dok je stranica sakrivena test se bilježi kao napušten, ali se ne predaje.
    await until(async () => assert.equal((await attemptRows(room))[0].leaveCount, 1));
    assert.equal((await attemptRows(room))[0].status, "joined");
    assert.equal(submits.length, 0);

    await setHidden(false);
    await heading(page, "Test je predan").waitFor();
    await assertSubmitted(room, "left", 1);
    assert.equal(submits.length, 1);
  },

  async "napuštanje sa otvorenim dijalogom"(run) {
    const room = await createRoom("active");
    const { page, submits, setHidden } = await join(run, room);

    await answer.single(page);
    await savedCount(room, 1);
    await openConfirm(page);
    await setHidden(true);
    await until(async () => assert.equal((await attemptRows(room))[0].leaveCount, 1));
    await setHidden(false);

    await heading(page, "Test je predan").waitFor();
    await confirmDialog(page).waitFor({ state: "detached" });
    await assertSubmitted(room, "left", 1);
    assert.equal(submits.length, 1);
  },

  async "istek vremena sa otvorenim dijalogom"(run) {
    const room = await createRoom("active");
    const { page, submits } = await join(run, room);

    await answer.cloze(page);
    await savedCount(room, 1);
    await openConfirm(page);
    // Novi rok stiže redovnim anketiranjem, dok je dijalog otvoren.
    await updateSession(room, { endsAt: new Date(Date.now() + 4_000) });
    assert.equal(submits.length, 0);

    await heading(page, "Test je predan").waitFor();
    await page.getByText("Vrijeme je isteklo, pa je test predan automatski.").waitFor();
    await confirmDialog(page).waitFor({ state: "detached" });
    await assertSubmitted(room, "time", 1);
    assert.equal(submits.length, 1);
  },

  async "offline pa online prije roka"(run) {
    const room = await createRoom("active");
    const { context, page } = await join(run, room);

    await answer.tf(page);
    await savedCount(room, 1);
    await context.setOffline(true);
    await answer.single(page);
    await answer.cloze(page);
    await page.getByText("Nije sačuvano").waitFor();
    assert.equal((await answerRows(room)).length, 1);

    await context.setOffline(false);
    await savedCount(room, 3);
    await page.getByText("Sačuvano", { exact: true }).waitFor();
    await submitAnyway(page);

    await heading(page, "Test je predan").waitFor();
    await page.getByText("Odgovori su sačuvani.").waitFor();
    await assertSubmitted(room, "student", 3);
  },

  async "offline preko roka: upozorenje i poslije reloada"(run) {
    const room = await createRoom("active");
    const { context, page } = await join(run, room);

    await answer.tf(page);
    await savedCount(room, 1);
    const endsAt = new Date(Date.now() + 6_000);
    const received = page.waitForResponse(async (response) => {
      if (!/\/api\/attempt\/[^/]+$/.test(response.url())) return false;
      return (await response.json()).endsAt === endsAt.toISOString();
    });
    await updateSession(room, { endsAt });
    await received;

    await context.setOffline(true);
    await answer.single(page);
    await answer.cloze(page);
    // Klijentu rok istekne bez veze: test ostaje otvoren i ništa ne stiže.
    await page.getByText("0:00", { exact: true }).waitFor();
    await page.getByText("Nije sačuvano").waitFor();
    assert.equal((await attemptRows(room))[0].status, "joined");
    // Na serveru je prošlo i dodatnih 10 s tolerancije (bez čekanja).
    await updateSession(room, { endsAt: new Date(Date.now() - 60_000) });
    await context.setOffline(false);

    await heading(page, "Test je predan").waitFor();
    await page.getByText(LOST_TWO).waitFor();
    await assertSubmitted(room, "time", 1);

    await page.reload();
    await heading(page, "Test je predan").waitFor();
    await page.getByText(LOST_TWO).waitFor();
    assert.equal(await page.getByText("Odgovori su sačuvani.").count(), 0);
    assert.equal((await answerRows(room)).length, 1);
  },

  async "otkazan lobi završava na „Test je završen“"(run) {
    const room = await createRoom("lobby");
    const { page } = await join(run, room);
    const teacher = await openConsole(run, room);
    await teacher.getByRole("button", { name: "Otkaži test" }).click();

    await heading(page, "Test je završen").waitFor();
    assert.equal(await page.getByText("možda").count(), 0);
    await until(async () => assert.equal((await sessionRow(room)).status, "closed"));
    assert.equal((await sessionRow(room)).startedAt, null);
    assert.equal((await attemptRows(room)).length, 0);
  },

  async "greška servera na spisku imena ne ruši stranicu"(run) {
    const room = await createRoom("lobby");
    const { page } = await newPage(run, { width: 390, height: 844 });
    await page.goto(`/j/${room.session.code}`);
    const name = page.getByRole("button", { name: room.student.name });
    await name.waitFor();

    const url = `**/api/join/${room.session.code}*`;
    await page.route(url, (route) =>
      route.fulfill({ status: 429, json: { error: "Previše pokušaja." } }),
    );
    await page.getByText("Previše pokušaja.").waitFor();
    assert.ok(await name.isVisible(), "spisak ostaje");

    await page.unroute(url);
    await page.getByText("Previše pokušaja.").waitFor({ state: "detached" });
    await name.click();
    await page.getByRole("button", { name: "To sam ja" }).click();
    await heading(page, "Sačekaj početak").waitFor();
  },

  async "spisak kvizova: trajanje, pokretanje i arhiviranje"(run) {
    const room = await createRoom("closed");
    const page = await openConsole(run, room);
    await page.goto("/teacher/quizzes");
    await page.getByLabel("Trajanje testa").selectOption({ label: "45 min" });
    await page.getByRole("button", { name: "Pokreni" }).click();
    await page.waitForURL(/\/teacher\/sessions\/(?!.*results)/);
    await page.getByText("45 min").first().waitFor();

    // Dok je test otvoren arhiviranje se odbija uz poruku.
    await page.goto("/teacher/quizzes");
    await page.getByRole("button", { name: "Arhiviraj kviz" }).click();
    await page.getByText("Kviz ima otvorenu sjednicu.").waitFor();

    await db
      .update(sessions)
      .set({ status: "closed" })
      .where(eq(sessions.quizId, room.quiz.id));
    await page.getByRole("button", { name: "Arhiviraj kviz" }).click();
    await page.getByRole("button", { name: "Arhiviraj kviz" }).waitFor({ state: "detached" });
  },

  async "redanje i pisani odgovor: od editora do ocjene"(run) {
    const closed = await createRoom("closed");
    const teacher = await openConsole(run, closed);
    await teacher.goto("/teacher/quizzes/new");
    await teacher.locator("#title").fill("Redanje i pisani odgovor");
    await teacher.locator("#classId").selectOption(closed.cls.id);

    const items = ["لَقِيتَهُ", "دَعَاكَ", "عَطَسَ"];
    await teacher.getByLabel("Tip pitanja 1").selectOption("ordering");
    await teacher.getByLabel("Tekst pitanja 1").fill("Poredaj prava muslimana.");
    while ((await teacher.getByLabel(/^Obriši pitanje 1, stavku/).count()) > items.length) {
      await teacher.getByLabel(/^Obriši pitanje 1, stavku/).last().click();
    }
    for (const [index, item] of items.entries()) {
      await teacher.getByLabel(`Pitanje 1, stavka ${index + 1}`).fill(item);
    }
    await teacher.getByRole("spinbutton").first().fill("2");

    await teacher.getByRole("button", { name: "Dodaj pitanje" }).click();
    await teacher.getByLabel("Tip pitanja 2").selectOption("text");
    await teacher.getByLabel("Tekst pitanja 2").fill("Navedi hadis o ahlaku.");
    await teacher.getByLabel(/Uzorni odgovor/).fill("TAJNI UZORNI ODGOVOR");
    await teacher.getByRole("spinbutton").nth(1).fill("4");
    await teacher.getByRole("button", { name: "Sačuvaj i otvori test" }).last().click();
    await teacher.waitForURL(/\/teacher\/sessions\//);
    const id = teacher.url().split("/").pop()!.split("?")[0]!;
    const [session] = await db.select().from(sessions).where(eq(sessions.id, id));
    const room = { ...closed, session: session! };

    const { page } = await join(run, room);
    const bodies: string[] = [];
    page.on("response", async (response) => {
      if (response.url().includes("/api/attempt/")) {
        bodies.push(await response.text().catch(() => ""));
      }
    });
    await teacher.getByRole("button", { name: "Počni test" }).click();
    await submitButton(page).waitFor();
    for (const item of items) {
      await page.getByRole("group", { name: "Neraspoređene stavke" })
        .getByRole("button", { name: item }).click();
    }
    // Predaja odmah poslije kucanja: ništa ne smije ostati neposlano.
    const written = "Najbolji od vas je najljepšeg ahlaka.\nخُلُقُهُ";
    await page.getByRole("textbox").fill(written);
    await page.getByText("2/2 odgovoreno").waitFor();
    await submitButton(page).click();
    await heading(page, "Test je predan").waitFor();
    await assertSubmitted(room, "student", 6);
    assert.deepEqual((await answerRows(room))[1]!.value, { text: written, points: null });
    assert.ok(bodies.length > 0);
    assert.ok(!bodies.join("").includes("TAJNI UZORNI"), "uzorni odgovor ne smije do učenika");

    await teacher.goto(`/teacher/sessions/${id}/results`);
    await teacher.getByText("Čeka pregled: 1.", { exact: false }).first().waitFor();
    if (process.env.BROWSER_TEST_SHOTS) {
      await teacher.screenshot({ path: `${process.env.BROWSER_TEST_SHOTS}/rezultati.png`, fullPage: true });
    }
    const points = teacher.getByLabel(/^Bodovi za /);
    await points.fill("5");
    await points.press("Enter");
    await teacher.getByText("Unesi cijeli broj od 0 do 4.").waitFor();
    await points.fill("3");
    await points.press("Enter");
    await teacher.getByText("Svi pisani odgovori su pregledani.", { exact: false }).waitFor();
    await assertSubmitted(room, "student", 9);
  },

  async "uvoz: pitanje s greškom ostaje u polju"(run) {
    const room = await createRoom("closed");
    const page = await openConsole(run, room);
    await page.goto("/teacher/quizzes/new");
    const field = page.locator("#quiz-import");
    await page.getByRole("button", { name: "Uvezi pitanja iz teksta" }).click();
    const bad = "2. Koliko?\nA) 3\nB) 4\nC) 6\nTačno: 3";
    await field.fill(`1. Prvo pitanje?\nTačno: T\n\n${bad}`);
    await page.getByRole("button", { name: "Dodaj pitanja" }).click();
    await page.getByText("Uvezeno pitanja: 1.").waitFor();
    assert.equal(await field.inputValue(), bad);
  },
};

async function runOne(
  { browser, baseUrl, stopped }: Options,
  name: string,
): Promise<boolean> {
  const run: Run = { browser, baseUrl, contexts: [], pages: [], pageErrors: [] };
  const startedAt = Date.now();
  let failure: unknown = null;
  try {
    await scenarios[name](run);
    assert.deepEqual(run.pageErrors, [], "greške na stranici");
  } catch (error) {
    failure = error;
  }
  const time = `${((Date.now() - startedAt) / 1000).toFixed(1)} s`;
  // Prekid gasi preglednik ispod scenarija; to nisu padovi.
  if (stopped()) return true;
  if (failure) {
    console.log(`PAD  ${name} (${time})\n${failure instanceof Error ? failure.message : failure}`);
    mkdirSync(".screenshots", { recursive: true });
    const slug = Object.keys(scenarios).indexOf(name) + 1;
    for (const [index, page] of run.pages.entries()) {
      const path = `.screenshots/browser-${slug}-${index + 1}.png`;
      await page.screenshot({ path, fullPage: true }).then(
        () => console.log(`     snimak: ${path}`),
        () => {},
      );
    }
  } else {
    console.log(`OK   ${name} (${time})`);
  }
  await Promise.all(run.contexts.map((context) => context.close().catch(() => {})));
  return !failure;
}

type Options = {
  browser: Browser;
  baseUrl: string;
  concurrency: number;
  stopped: () => boolean;
};

/** Vraća broj palih scenarija. */
export async function runScenarios(options: Options): Promise<number> {
  const queue = Object.keys(scenarios);
  let failed = 0;
  await Promise.all(
    Array.from({ length: options.concurrency }, async () => {
      for (let name = queue.shift(); name && !options.stopped(); name = queue.shift()) {
        if (!(await runOne(options, name))) failed += 1;
      }
    }),
  );
  return failed;
}
