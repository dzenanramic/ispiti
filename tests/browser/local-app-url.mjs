/**
 * Zaštita za skripte koje u pregledniku upisuju podatke: smiju gađati samo
 * aplikaciju na ovom računaru. Ne može provjeriti koju bazu ta aplikacija
 * koristi.
 */
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/**
 * Vraća origin (`http://localhost:3000`) ili baca grešku.
 * @param {string} url
 * @returns {string}
 */
export function assertLocalAppUrl(url) {
  let parsed = null;
  try {
    parsed = new URL(url);
  } catch {
    // Odbija se ispod.
  }
  if (!parsed || !["http:", "https:"].includes(parsed.protocol) || !LOCAL_HOSTS.includes(parsed.hostname)) {
    // URL se ne ispisuje jer može sadržavati lozinku.
    throw new Error(
      "Adresa aplikacije odbijena: dozvoljena je samo lokalna (localhost, 127.0.0.1 ili ::1).",
    );
  }
  return parsed.origin;
}
