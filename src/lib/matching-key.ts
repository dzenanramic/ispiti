import "server-only";
import { createHmac } from "node:crypto";
import type { QuestionPair } from "@/lib/types";

/**
 * Raspored desne kolone kod povezivanja parova, da učenik iz odgovora servera
 * ne može pročitati koja desna stavka pripada kojoj lijevoj.
 *
 * Dvije vrste indeksa desne stavke:
 * - izvorni `i`: mjesto u `pairs` (lijevi `i` ide uz desni `i`). Samo ovi se
 *   čuvaju u bazi i boduju.
 * - prikazani `d`: mjesto u izmiješanom `right[]` koje učenik vidi i šalje.
 *
 * `order[d] = i`: na prikazanom mjestu `d` stoji desna stavka izvornog para `i`.
 * U oba oblika odgovora pozicija u nizu je lijevi par; `-1` (nespojeno) se ne
 * mijenja.
 */

/** Odvaja ovu upotrebu tajne od ostalih (npr. potpisivanja JWT-a). */
const DOMAIN = "ispiti:matching-order:v1";

/** Beskonačan niz 32-bitnih brojeva izveden HMAC-SHA256 u brojačkom režimu. */
function* randomWords(attemptId: string, questionId: string): Generator<number, never> {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET nije postavljen — postavi ga u .env.local");

  for (let counter = 0; ; counter += 1) {
    const block = createHmac("sha256", secret)
      .update(`${DOMAIN}\0${attemptId}\0${questionId}\0${counter}`)
      .digest();
    for (let offset = 0; offset < block.length; offset += 4) {
      yield block.readUInt32BE(offset);
    }
  }
}

/**
 * `order[d] = i` za jedan pokušaj i pitanje; isto pri svakom pozivu.
 *
 * Fisher–Yates bez pristrasnosti: sve permutacije su jednako vjerovatne,
 * uključujući i onu koja ništa ne pomjera. Njeno izbjegavanje bi odalo ključ:
 * kod dva para ostala bi samo zamjena, pa bi se tačan odgovor znao unaprijed.
 */
export function matchingOrder(attemptId: string, questionId: string, size: number): number[] {
  const words = randomWords(attemptId, questionId);
  const order = Array.from({ length: size }, (_, i) => i);
  for (let last = size - 1; last > 0; last -= 1) {
    const range = last + 1;
    // Odbacivanje viška, da ostatak dijeljenja ne favorizuje male brojeve.
    const limit = 2 ** 32 - (2 ** 32 % range);
    let word = words.next().value;
    while (word >= limit) word = words.next().value;
    const pick = word % range;
    [order[last], order[pick]] = [order[pick], order[last]];
  }
  return order;
}

/** Odgovor učenika (prikazani indeksi `d`) → zapis za bazu (izvorni `i`). */
export function toStoredIndices(order: number[], displayed: number[]): number[] {
  return displayed.map((d) => order[d] ?? -1);
}

/** Zapis iz baze (izvorni indeksi `i`) → ono što učenik vidi (prikazani `d`). */
export function toDisplayedIndices(order: number[], stored: number[]): number[] {
  return stored.map((i) => order.indexOf(i));
}

/** Parovi u obliku koji smije do učenika: dvije odvojene kolone. */
export function matchingColumns(
  order: number[],
  pairs: QuestionPair[],
): { left: string[]; right: string[] } {
  return {
    left: pairs.map((pair) => pair.left),
    right: order.map((i) => pairs[i].right),
  };
}
