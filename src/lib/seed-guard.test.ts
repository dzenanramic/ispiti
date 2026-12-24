import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { checkSeedTarget } from "./seed-guard";

const PASSWORD = "tajna-lozinka";

function refusal(url: string | undefined, allowRemote = false): string {
  try {
    checkSeedTarget(url, allowRemote);
  } catch (error) {
    // Cijeli objekt greške, onako kako bi ga console.error mogao ispisati.
    const { message, stack, cause } = error as Error;
    const printed = JSON.stringify({ ...(error as object), message, stack, cause });
    expect(printed).not.toContain(PASSWORD);
    expect(printed).not.toContain("postgres://");
    return message;
  }
  throw new Error("Očekivano je odbijanje.");
}

describe("checkSeedTarget", () => {
  it.each([
    [`postgres://ispiti:${PASSWORD}@localhost:5434/ispiti`, "localhost"],
    [`postgresql://ispiti:${PASSWORD}@127.0.0.1:5434/ispiti?sslmode=disable`, "127.0.0.1"],
    [`postgres://ispiti:${PASSWORD}@[::1]:5434/ispiti`, "[::1]"],
    ["postgres://LocalHost/ispiti", "localhost"],
    [`postgres://ispiti:a@${PASSWORD}@localhost/ispiti`, "localhost"],
  ])("dozvoljava lokalni URL %#", (url, host) => {
    expect(checkSeedTarget(url, false)).toBe(host);
  });

  it.each([
    `postgres://u:${PASSWORD}@db.example.invalid:6543/postgres`,
    `postgres://u:${PASSWORD}@localhost.example.invalid/db`,
    `postgres://u:${PASSWORD}@127.0.0.1.example.invalid/db`,
    `postgres://localhost:${PASSWORD}@db.example.invalid/db`,
    `postgres://u:${PASSWORD}@db.example.invalid/localhost?application_name=127.0.0.1`,
    `postgres://u:${PASSWORD}@db.example.invalid#@localhost`,
    `postgres://u:${PASSWORD}@[2001:db8::1]:5432/db`,
  ])("odbija udaljeni host %#", (url) => {
    expect(refusal(url)).toContain("nije lokalna");
  });

  it.each([
    `postgres://u:${PASSWORD}@localhost,db.example.invalid/db`,
    `postgres://u:${PASSWORD}@localhost%2Cdb.example.invalid/db`,
    // URL ovdje vidi "localhost", a `postgres` bi se spojio na udaljeni host.
    `postgres://u:${PASSWORD}@db.example.invalid,x@localhost/db`,
  ])("odbija listu hostova i uz dozvolu %#", (url) => {
    expect(refusal(url)).toContain("više hostova");
    expect(refusal(url, true)).toContain("više hostova");
  });

  it.each([
    "nije-url",
    "localhost:5432/ispiti",
    "postgres:///ispiti",
    `postgres://u:${PASSWORD}@/ispiti`,
    `postgres://u:${PASSWORD}@localhost:port/ispiti`,
    `postgres://u:${PASSWORD}@%zz/ispiti`,
    `postgres://u:x@${PASSWORD}/y@db.example.invalid/ispiti`,
  ])("odbija nečitljiv URL i uz dozvolu %#", (url) => {
    expect(refusal(url)).toContain("ne može pouzdano");
    expect(refusal(url, true)).toContain("ne može pouzdano");
  });

  it("odbija kad URL nije postavljen", () => {
    expect(refusal(undefined)).toContain("nije postavljen");
    expect(refusal("")).toContain("nije postavljen");
  });

  it("uz dozvolu pušta udaljeni host", () => {
    const url = `postgres://u:${PASSWORD}@db.example.invalid/db`;
    expect(checkSeedTarget(url, true)).toBe("db.example.invalid");
  });

  // Kreiranje klijenta ne otvara vezu, pa se može pitati kuda bi se spojio.
  it.each([
    "postgres://u:p@localhost:5434/db",
    "postgres://u:p@127.0.0.1/db",
    "postgres://u:p@localhost/db?host=db.example.invalid",
    "postgres://u:p@localhost/db?hostname=db.example.invalid&port=1",
  ])("host se poklapa s onim koji koristi `postgres` %#", (url) => {
    expect(postgres(url).options.host).toEqual([checkSeedTarget(url, false)]);
  });
});
