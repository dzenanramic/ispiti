/**
 * Zaštita: testovi brišu cijelu bazu, pa smiju samo na lokalnu bazu čije ime
 * završava sa `_test`. URL dolazi iz `TEST_DATABASE_URL` (nikad iz
 * `DATABASE_URL`), pa više kopija repozitorija može testirati na različitim
 * portovima. Ovaj modul se ni na šta ne spaja.
 */
export const DEFAULT_TEST_DATABASE_URL =
  "postgres://ispiti:ispiti@127.0.0.1:5435/ispiti_test";

// Namjerno strog oblik umjesto parsiranja: `postgres` driver prihvata i više
// hostova, procentno kodiranje i parametre (`?database=...`) koji bi mogli
// zaobići provjeru hosta ili imena baze.
const SAFE_URL =
  /^postgres(ql)?:\/\/([\w.~-]+(:[\w.~-]*)?@)?(localhost|127\.0\.0\.1)(:\d{1,5})?\/\w+_test$/;

export function assertTestDatabaseUrl(url: string): string {
  if (!SAFE_URL.test(url)) {
    // URL se ne ispisuje jer može sadržavati lozinku.
    throw new Error(
      "TEST_DATABASE_URL odbijen: dozvoljena je samo lokalna baza (localhost ili 127.0.0.1) " +
        "čije ime završava sa _test, bez dodatnih parametara.",
    );
  }
  return url;
}

export function testDatabaseUrl(): string {
  return assertTestDatabaseUrl(process.env.TEST_DATABASE_URL || DEFAULT_TEST_DATABASE_URL);
}
