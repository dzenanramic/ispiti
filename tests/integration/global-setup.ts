import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { testDatabaseUrl } from "./helpers/database-url";

/** Jednom po pokretanju: obriši test bazu i primijeni migracije iz `drizzle/`. */
export default async function setup() {
  // Provjera ide prije bilo kakvog spajanja.
  const url = testDatabaseUrl();
  const client = postgres(url, { max: 1, ssl: false, onnotice: () => {} });

  try {
    const [{ name }] = await client`select current_database() as name`;
    if (!String(name).endsWith("_test")) {
      throw new Error(`Baza "${name}" nije test baza.`);
    }
    await client`drop schema if exists drizzle cascade`;
    await client`drop schema if exists public cascade`;
    await client`create schema public`;
    await migrate(drizzle(client), {
      migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)),
    });
  } finally {
    await client.end();
  }
}
