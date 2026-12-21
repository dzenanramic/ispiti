import { describe, expect, it } from "vitest";
import * as parseQuestions from "@/lib/parse-questions";
import {
  countBlanks,
  normalizeArabicLigatures,
  normalizeBlankMarkers,
} from "@/lib/parse-questions";

// `normalizeArabicForMatch` je dio ugovora paralelne izmjene parsera; dok ta
// izmjena ne sleti, pristupamo joj preko namespace importa da ostali testovi
// u ovom fajlu i dalje rade, a njezini testovi padnu s jasnom porukom.
const withMatchNormalize = parseQuestions as typeof parseQuestions & {
  normalizeArabicForMatch?: (text: string) => string;
};

function normalizeForMatch(text: string): string {
  const fn = withMatchNormalize.normalizeArabicForMatch;
  if (typeof fn !== "function") {
    throw new Error(
      "normalizeArabicForMatch nije eksportovan iz @/lib/parse-questions",
    );
  }
  return fn(text);
}

describe("normalizeArabicLigatures", () => {
  it("ﷺ se razlaže u „صلى الله عليه وسلم“", () => {
    expect(normalizeArabicLigatures("ﷺ")).toBe("صلى الله عليه وسلم");
    expect(normalizeArabicLigatures("قال ﷺ: …")).toContain(
      "صلى الله عليه وسلم",
    );
  });

  it("﴿﴾ postaju obične zagrade", () => {
    expect(normalizeArabicLigatures("﴿1﴾")).toBe("(1)");
  });
});

describe("normalizeBlankMarkers", () => {
  it("tri tačke NISU praznina", () => {
    const normalized = normalizeBlankMarkers("Čekaj... malo");
    expect(normalized).toContain("...");
    expect(normalized).not.toContain("_____");
    expect(countBlanks("Čekaj... malo")).toBe(0);
  });

  it("[___] postaje standardna praznina", () => {
    expect(normalizeBlankMarkers("[___]")).toBe("_____");
  });

  it("oznaka i praznina razdvojene novim redom spajaju se u „_____ (n)“", () => {
    expect(normalizeBlankMarkers("( 2)\n_____")).toBe("_____ (2)");
  });

  it("obrnuti RTL oblik „(1)_____“ normalizuje se u „_____ (1)“", () => {
    expect(normalizeBlankMarkers("(1)_____")).toBe("_____ (1)");
  });
});

describe("normalizeArabicForMatch", () => {
  it("skida harekate: بِسُنَّتِي ≡ بسُنَّتِي", () => {
    expect(normalizeForMatch("بِسُنَّتِي")).toBe(normalizeForMatch("بسُنَّتِي"));
    expect(normalizeForMatch("بِسُنَّتِي")).not.toMatch(/[\u064B-\u065F\u0670]/);
  });

  it("skida tatweel (kashida): بســنتي ≡ بسنتي", () => {
    expect(normalizeForMatch("بسنــتي")).toBe(normalizeForMatch("بسنتي"));
  });

  it("ٱ (U+0671) mapira na ا: ٱلله ≡ الله", () => {
    expect(normalizeForMatch("ٱلله")).toBe(normalizeForMatch("الله"));
    expect(normalizeForMatch("ٱستوى")).toBe(normalizeForMatch("استوى"));
  });
});
