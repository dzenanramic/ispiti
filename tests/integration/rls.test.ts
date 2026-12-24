import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { db } from "@/db";

it("svaka tabela ima uključen RLS (inače je javna kroz Supabase API)", async () => {
  const rows = await db.execute<{ relname: string; relrowsecurity: boolean }>(sql`
    select c.relname, c.relrowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  `);
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.filter((row) => !row.relrowsecurity).map((row) => row.relname)).toEqual([]);
});
