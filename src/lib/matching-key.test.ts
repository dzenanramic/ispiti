import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  matchingColumns,
  matchingOrder,
  toDisplayedIndices,
  toStoredIndices,
} from "./matching-key";

const previous = process.env.AUTH_SECRET;
beforeAll(() => {
  process.env.AUTH_SECRET = "tajna-samo-za-testove";
});
afterAll(() => {
  process.env.AUTH_SECRET = previous;
});

const SIZES = [2, 3, 4, 5, 6, 7, 8];
/** Deterministički ID-jevi, da test uvijek provjerava iste slučajeve. */
const IDS = Array.from({ length: 200 }, (_, n) => `pokusaj-${n}`);

/** Sve vrste odgovora za `size` parova: puni, djelimični, prazni i skraćeni. */
function samples(size: number): number[][] {
  const identity = Array.from({ length: size }, (_, i) => i);
  return [
    identity,
    [...identity].reverse(),
    identity.map(() => -1),
    identity.map((i) => (i % 2 === 0 ? -1 : i)),
    identity.map((i) => (i % 2 === 0 ? (i + 1) % size : -1)),
    identity.slice(0, size - 1),
    [],
  ];
}

describe("raspored desne kolone", () => {
  it.each(SIZES)("je permutacija i preslikava se u oba smjera (%i parova)", (size) => {
    const pairs = Array.from({ length: size }, (_, i) => ({ left: `L${i}`, right: `D${i}` }));
    for (const id of IDS) {
      const order = matchingOrder(id, "pitanje", size);
      expect([...order].sort((a, b) => a - b)).toEqual(pairs.map((_, i) => i));

      for (const value of samples(size)) {
        expect(toStoredIndices(order, toDisplayedIndices(order, value))).toEqual(value);
        expect(toDisplayedIndices(order, toStoredIndices(order, value))).toEqual(value);
      }

      // Ono što učenik vidi na mjestu `d` je desna stavka koja se upiše za `d`.
      const { left, right } = matchingColumns(order, pairs);
      expect(left).toEqual(pairs.map((pair) => pair.left));
      right.forEach((text, d) => {
        const [stored] = toStoredIndices(order, [d]);
        expect(pairs[stored].right).toBe(text);
      });
    }
  });

  it("čuva -1 i vrijednosti van opsega pretvara u -1", () => {
    expect(toStoredIndices([2, 0, 1], [-1, 0, 7])).toEqual([-1, 2, -1]);
    expect(toDisplayedIndices([2, 0, 1], [-1, 2, 7])).toEqual([-1, 0, -1]);
  });

  it("isti je pri svakom pozivu", () => {
    for (const size of SIZES) {
      expect(matchingOrder("a", "p", size)).toEqual(matchingOrder("a", "p", size));
    }
  });

  it("zavisi od pokušaja, pitanja i tajne", () => {
    const orders = (make: (id: string) => number[]) => IDS.map((id) => make(id).join(""));
    const base = orders((id) => matchingOrder(id, "p", 8));
    expect(new Set(base).size).toBeGreaterThan(195);
    expect(orders((id) => matchingOrder(id, "q", 8))).not.toEqual(base);

    process.env.AUTH_SECRET = "druga-tajna";
    expect(orders((id) => matchingOrder(id, "p", 8))).not.toEqual(base);
    process.env.AUTH_SECRET = "tajna-samo-za-testove";
  });

  it.each([2, 3, 4])("bira sve permutacije, i neizmijenjenu, podjednako (%i)", (size) => {
    const total = [1, 1, 2, 6, 24][size];
    const counts = new Map<string, number>();
    for (let n = 0; n < total * 500; n += 1) {
      const key = matchingOrder(`id-${n}`, "p", size).join("");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(counts.size).toBe(total);
    for (const count of counts.values()) {
      expect(count).toBeGreaterThan(400);
      expect(count).toBeLessThan(600);
    }
  });
});
