/**
 * Zamjene za `next/headers`, `next/cache` i `next/navigation` (uključuje ih
 * `setup.ts`). Ne uvozi ništa iz aplikacije.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { vi } from "vitest";

export type RequestContext = { cookies: Map<string, string>; headers: Headers };

/** Kontekst po pozivu, pa istovremeni pozivi (npr. utrke) ne dijele kolačiće. */
export const requestContext = new AsyncLocalStorage<RequestContext>();

let ipCounter = 0;

/** Nova IP adresa pri svakom pozivu, da limiti u memoriji ne smetaju testovima. */
export function uniqueIp(): string {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

// Izvan `requestContext.run` poziv je anoniman: prazni kolačići.
function current(): RequestContext {
  return (
    requestContext.getStore() ?? {
      cookies: new Map(),
      headers: new Headers({ "x-forwarded-for": uniqueIp() }),
    }
  );
}

export const headersModule = {
  cookies: async () => {
    const jar = current().cookies;
    return {
      get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
      set: (name: string, value: string) => void jar.set(name, value),
      delete: (name: string) => void jar.delete(name),
    };
  },
  headers: async () => current().headers,
};

export const revalidatePath = vi.fn<(path: string) => void>();
export const cacheModule = { revalidatePath };

export class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`redirect: ${url}`);
  }
}

export const navigationModule = {
  redirect: (url: string): never => {
    throw new RedirectSignal(url);
  },
  notFound: (): never => {
    throw new Error("notFound");
  },
};
