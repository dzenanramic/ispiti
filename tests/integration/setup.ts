import { afterAll, vi } from "vitest";
import { testDatabaseUrl } from "./helpers/database-url";

// Izvršava se prije svakog test fajla, dakle prije uvoza modula aplikacije
// (`@/db` i `@/lib/auth` čitaju okruženje pri uvozu).
process.env.DATABASE_URL = testDatabaseUrl();
process.env.AUTH_SECRET = "tajna-samo-za-integracijske-testove";
delete process.env.DIRECT_URL;
delete process.env.DEEPSEEK_API_KEY;
delete process.env.NEXT_PUBLIC_APP_URL;

vi.mock("next/headers", async () => (await import("./helpers/next-mocks")).headersModule);
vi.mock("next/cache", async () => (await import("./helpers/next-mocks")).cacheModule);
vi.mock("next/navigation", async () => (await import("./helpers/next-mocks")).navigationModule);

afterAll(async () => {
  const { client } = await import("@/db");
  await client.end();
});
