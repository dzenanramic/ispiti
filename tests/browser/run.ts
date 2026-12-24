/**
 * `npm run test:browser`: učenički tok u pravom pregledniku nad lokalnom test
 * bazom. Redom: provjere, `next build`, pražnjenje i migracija baze,
 * `next start` na slobodnom portu, scenariji iz `scenarios.ts`.
 *
 * Baza dolazi samo iz `TEST_DATABASE_URL` (ista zaštita kao kod
 * integracijskih testova) i **briše se** pri svakom pokretanju.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { join } from "node:path";
import { testDatabaseUrl } from "../integration/helpers/database-url";
import { assertLocalAppUrl } from "./local-app-url.mjs";

const ROOT = join(__dirname, "..", "..");
const NEXT = join(ROOT, "node_modules", "next", "dist", "bin", "next");
/** Koliko scenarija radi istovremeno. */
const CONCURRENCY = Number(process.env.BROWSER_TEST_CONCURRENCY) || 4;

const running = new Set<ChildProcess>();
let closeBrowser: (() => Promise<void>) | null = null;
/** Postavljeno poslije Ctrl+C: ništa novo se ne pokreće niti prijavljuje. */
let stopping = false;

/**
 * Svako dijete dobija svoju grupu procesa, pa gašenje obuhvata i njegove
 * radnike, a Ctrl+C iz terminala ne stiže mimo nas.
 */
function start(args: string[], env: NodeJS.ProcessEnv) {
  if (stopping) throw new Error("Prekinuto.");
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const collect = (chunk: Buffer) => {
    output = (output + chunk.toString()).slice(-20_000);
  };
  child.stdout!.on("data", collect);
  child.stderr!.on("data", collect);
  running.add(child);
  const exited = new Promise<number | null>((resolve) => {
    child.on("close", (code) => {
      running.delete(child);
      resolve(code);
    });
  });
  return { child, exited, output: () => output };
}

/** Gasi samo grupe koje je `start` pokrenuo. */
function signalChildren(signal: NodeJS.Signals) {
  for (const child of running) {
    try {
      process.kill(-child.pid!, signal);
    } catch {
      // Već ugašen.
    }
  }
}

async function cleanup() {
  await closeBrowser?.().catch(() => {});
  signalChildren("SIGTERM");
  const deadline = Date.now() + 5_000;
  while (running.size > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  signalChildren("SIGKILL");
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    stopping = true;
    console.error(`\nPrekinuto (${signal}), gasim pokrenute procese…`);
    void cleanup().finally(() => process.exit(130));
  });
}
process.on("exit", () => signalChildren("SIGKILL"));

function freePort(): Promise<number> {
  const wanted = Number(process.env.BROWSER_TEST_PORT) || 0;
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", () => reject(new Error(`Port ${wanted} je zauzet.`)));
    server.listen(wanted, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

/**
 * Next učitava `.env.local`, ali varijable procesa imaju prednost. Ovo to
 * provjerava Nextovim učitavačem prije nego što se išta dira.
 */
async function assertAppEnv(env: NodeJS.ProcessEnv) {
  const script = `
    const { loadEnvConfig } = require("@next/env");
    const keys = ["DATABASE_URL", "AUTH_SECRET", "DEEPSEEK_API_KEY", "NEXT_PUBLIC_APP_URL"];
    const wanted = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
    const wrong = keys.filter((key) => process.env[key] !== wanted[key]);
    if (wrong.length) { console.log(wrong.join(", ")); process.exit(1); }
  `;
  const check = start(["-e", script], env);
  if ((await check.exited) !== 0) {
    // Samo imena varijabli, nikad vrijednosti.
    throw new Error(`Aplikacija ne bi koristila test okruženje: ${check.output().trim()}`);
  }
}

async function main() {
  const startedAt = Date.now();
  const elapsed = (since: number) => `${((Date.now() - since) / 1000).toFixed(1)} s`;

  // Sve provjere idu prije ikakvog spajanja ili pisanja.
  const databaseUrl = testDatabaseUrl();
  const port = await freePort();
  const baseUrl = assertLocalAppUrl(`http://127.0.0.1:${port}`);
  const appEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "production",
    DATABASE_URL: databaseUrl,
    DIRECT_URL: "",
    AUTH_SECRET: randomBytes(32).toString("hex"),
    DEEPSEEK_API_KEY: "",
    NEXT_PUBLIC_APP_URL: baseUrl,
    NEXT_TELEMETRY_DISABLED: "1",
  };
  await assertAppEnv(appEnv);

  // Preglednik se pokreće prvi: ako ga nema, odmah se zna.
  const { chromium } = await import("playwright");
  const browser = await chromium
    .launch({
      channel: "chrome",
      headless: true,
      // Signale obrađujemo sami, da se ugasi i server.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    })
    .catch((error: Error) => {
      throw new Error(`Google Chrome se ne može pokrenuti (vidi README): ${error.message}`);
    });
  closeBrowser = () => browser.close();

  let step = Date.now();
  const build = start([NEXT, "build"], appEnv);
  if ((await build.exited) !== 0) throw new Error(`next build nije uspio:\n${build.output()}`);
  console.log(`build ${elapsed(step)}`);

  step = Date.now();
  // Briše šemu i primjenjuje migracije; sama još jednom provjerava bazu.
  await (await import("../integration/global-setup")).default();
  console.log(`baza ${elapsed(step)}`);

  step = Date.now();
  const app = start([NEXT, "start", "-H", "127.0.0.1", "-p", String(port)], appEnv);
  while (!app.output().includes("Ready")) {
    if (app.child.exitCode !== null || Date.now() - step > 60_000) {
      throw new Error(`Aplikacija se nije pokrenula:\n${app.output()}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  console.log(`aplikacija ${baseUrl} ${elapsed(step)}`);

  // Fixtures uvoze `@/db`, koji čita okruženje pri uvozu.
  process.env.DATABASE_URL = databaseUrl;
  const { client } = await import("@/db");
  try {
    const { runScenarios } = await import("./scenarios");
    step = Date.now();
    const failed = await runScenarios({
      browser,
      baseUrl,
      concurrency: CONCURRENCY,
      stopped: () => stopping,
    });
    if (stopping) return;
    console.log(`scenariji ${elapsed(step)}, ukupno ${elapsed(startedAt)}`);
    if (failed > 0) {
      console.log(`Palo scenarija: ${failed}. Kraj izlaza servera:\n${app.output().slice(-3_000)}`);
      process.exitCode = 1;
    }
  } finally {
    await client.end();
  }
}

main()
  .catch((error) => {
    if (stopping) return;
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(cleanup);
