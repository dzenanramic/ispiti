import { headers } from "next/headers";

/**
 * Vraća javni origin aplikacije za QR kodove i linkove za učenike.
 *
 * `NEXT_PUBLIC_APP_URL` mora biti samo origin (npr. https://ispiti.vercel.app).
 * Ako je greškom upisan URL sa putanjom (npr. Vercel dashboard link), ignorišemo
 * ga i koristimo stvarni host zahtjeva — bolje i pogrešan env nego QR koji vodi
 * na 404.
 *
 * U produkciji `x-forwarded-host` se namjerno ignoriše: klijent ga može
 * podmetnuti (host header injection) i tako otrovati QR/linkove. Tada se
 * preferira `NEXT_PUBLIC_APP_URL`, a fallback je sanitizovani `host` header.
 * U razvoju (npr. pristup s LAN adrese telefona) ponašanje ostaje isto kao
 * prije: forwarded host/proto imaju prednost.
 */

// hostname ili IPv4 sa opcjonalnim portom, npr. `ispiti.vercel.app`,
// `192.168.1.10:3000`, `localhost:3000`.
const HOST_RE =
  /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?::\d{1,5})?$/;
// IPv6 literal za lokalni razvoj, npr. `[::1]:3000`.
const IPV6_HOST_RE = /^\[[0-9a-fA-F:]+\](?::\d{1,5})?$/;

let warnedMissingAppUrl = false;

function sanitizeHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  // Forwarded headeri mogu biti lista od više proxyja — uzimamo prvi unos.
  const host = raw.split(",")[0]?.trim();
  if (!host) return null;
  return HOST_RE.test(host) || IPV6_HOST_RE.test(host) ? host : null;
}

export async function getBaseUrl(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const isProduction = process.env.NODE_ENV === "production";

  if (configured) {
    try {
      const url = new URL(configured);
      const isHttp = url.protocol === "http:" || url.protocol === "https:";
      const isOrigin = url.pathname === "/" || url.pathname === "";
      if (isHttp && isOrigin && !url.search && !url.hash) {
        return url.origin;
      }
      console.warn(
        `[ispiti] NEXT_PUBLIC_APP_URL nije origin (${configured}); koristim host zahtjeva.`,
      );
    } catch {
      console.warn(
        `[ispiti] NEXT_PUBLIC_APP_URL nije ispravan URL (${configured}); koristim host zahtjeva.`,
      );
    }
  } else if (isProduction && !warnedMissingAppUrl) {
    warnedMissingAppUrl = true;
    console.warn(
      "[ispiti] NEXT_PUBLIC_APP_URL nije postavljen u produkciji — postavi ga " +
        "(npr. https://tvoj.domen) u .env.local da javni QR/linkovi ne zavise " +
        "od headera zahtjeva.",
    );
  }

  const headerStore = await headers();

  if (isProduction) {
    // Ne vjerujemo x-forwarded-host ni x-forwarded-proto; javni origin je
    // HTTPS, a fallback je sanitizovani Host header.
    const host = sanitizeHost(headerStore.get("host")) ?? "localhost:3000";
    return `https://${host}`;
  }

  const host =
    sanitizeHost(headerStore.get("x-forwarded-host")) ??
    sanitizeHost(headerStore.get("host")) ??
    "localhost:3000";
  const forwardedProto = headerStore.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto =
    forwardedProto === "http" || forwardedProto === "https"
      ? forwardedProto
      : host.includes("localhost")
        ? "http"
        : "https";

  return `${proto}://${host}`;
}
