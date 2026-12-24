import { sql } from "drizzle-orm";
import { db } from "@/db";
import { testDatabaseUrl } from "./database-url";

/** Prazni sve tabele. Tipično: `beforeEach(resetDb)`. */
export async function resetDb(): Promise<void> {
  // Još jedna provjera prije brisanja: i env i ime baze na serveru.
  if (process.env.DATABASE_URL !== testDatabaseUrl()) {
    throw new Error("DATABASE_URL se razlikuje od test baze; brisanje je odbijeno.");
  }
  const [{ name }] = await db.execute<{ name: string }>(sql`select current_database() as name`);
  if (!name.endsWith("_test")) throw new Error(`Baza "${name}" nije test baza.`);

  // Sve ostale tabele vise o nastavnicima preko stranih ključeva.
  await db.execute(sql`truncate table teachers cascade`);
}
