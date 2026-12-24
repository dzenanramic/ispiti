// Brana da demo seed (a naročito --reset) ne pogodi udaljenu bazu.

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/**
 * Vraća host na koji bi se `postgres` klijent spojio za dati DATABASE_URL, ili
 * baca grešku ako seed nije dozvoljen. Poruke nikad ne sadrže URL ni lozinku.
 */
export function checkSeedTarget(databaseUrl: string | undefined, allowRemote: boolean): string {
  if (!databaseUrl) {
    throw new Error("Odbijam seed: DATABASE_URL nije postavljen.");
  }

  // Isto izdvajanje hosta kao u `postgres` biblioteci: od PRVOG "@" (URL uzima
  // posljednji), a lista hostova odvojenih zarezom ima prednost nad URL hostom.
  const afterScheme = databaseUrl.slice(databaseUrl.indexOf("://") + 3);
  const authority = afterScheme.split(/[?/]/)[0];

  let host = "";
  let hasHostList = false;
  try {
    hasHostList = decodeURIComponent(authority.slice(authority.indexOf("@") + 1)).includes(",");
    if (!hasHostList) host = new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    // Originalna greška se ne prosljeđuje: TypeError nosi cijeli URL s lozinkom.
    host = "";
  }

  if (hasHostList) {
    throw new Error("Odbijam seed: DATABASE_URL navodi više hostova.");
  }
  // Bez hosta klijent bi uzeo PGHOST. "@" iza hosta znači da lozinka sadrži
  // nekodiran znak, pa bi "host" mogao biti dio lozinke.
  if (!host || afterScheme.slice(authority.length).includes("@")) {
    throw new Error(
      "Odbijam seed: iz DATABASE_URL se ne može pouzdano pročitati host " +
        "(posebne znakove u lozinki kodiraj, npr. @ kao %40).",
    );
  }

  if (!LOCAL_HOSTS.includes(host) && !allowRemote) {
    throw new Error(
      `Odbijam seed: baza na hostu "${host}" nije lokalna. Ako zaista želiš ` +
        "upisati demo podatke u nju (--reset briše sve), postavi ISPITI_ALLOW_REMOTE_SEED=true.",
    );
  }

  return host;
}
