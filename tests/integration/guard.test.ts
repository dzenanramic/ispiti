import { describe, expect, it } from "vitest";
import { assertTestDatabaseUrl } from "./helpers/database-url";

describe("zaštita test baze", () => {
  it.each([
    "postgres://ispiti:ispiti@127.0.0.1:5435/ispiti_test",
    "postgresql://localhost/a_test",
  ])("prihvata %s", (url) => {
    expect(assertTestDatabaseUrl(url)).toBe(url);
  });

  it.each([
    "postgres://ispiti:ispiti@127.0.0.1:5434/ispiti",
    "postgres://u:p@db.example.com:5432/ispiti_test",
    "postgres://u:p@localhost.example.com/ispiti_test",
    "postgres://u:p@localhost,db.example.com/ispiti_test",
    "postgres://u:p@localhost%2Cdb.example.com/ispiti_test",
    "postgres://u:p@db.example.com/prod?x=@localhost/ispiti_test",
    "postgres://u:p@localhost/ispiti_test?database=prod",
    "postgres://u:p@localhost/ispiti_test/",
    "postgres://u:p@localhost/ispiti_testni",
    "mysql://u:p@localhost/ispiti_test",
    "",
  ])("odbija %s", (url) => {
    expect(() => assertTestDatabaseUrl(url)).toThrow("TEST_DATABASE_URL odbijen");
  });
});
