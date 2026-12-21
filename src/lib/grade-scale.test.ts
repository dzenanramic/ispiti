import { describe, expect, it } from "vitest";
import { percent } from "@/lib/format";
import {
  GRADE_THRESHOLDS,
  autoGrade,
  effectiveGrade,
  gradeFromPercent,
} from "@/lib/grade-scale";

describe("gradeFromPercent — granice pragova", () => {
  it.each([
    [0, 1],
    [40, 1],
    [41, 2],
    [55, 2],
    [56, 3],
    [70, 3],
    [71, 4],
    [85, 4],
    [86, 5],
    [100, 5],
  ])("%i%% → ocjena %i", (pct, grade) => {
    expect(gradeFromPercent(pct)).toBe(grade);
  });

  it("pragovi su sortirani od najviše ocjene naniže", () => {
    const mins = GRADE_THRESHOLDS.map((t) => t.minPercent);
    expect(mins).toEqual([...mins].sort((a, b) => b - a));
    expect(GRADE_THRESHOLDS.map((t) => t.grade)).toEqual([5, 4, 3, 2, 1]);
  });
});

describe("percent + autoGrade — ocjena iz zaokruženog procenta", () => {
  it("81/200 = 40,5% se zaokružuje na 41%", () => {
    expect(percent(81, 200)).toBe(41);
  });

  it("zaokruživanje odlučuje ocjenu: 81/200 → 2, a 80/200 → 1", () => {
    expect(autoGrade(81, 200)).toBe(2);
    expect(autoGrade(80, 200)).toBe(1);
  });

  it("max = 0 daje 0% i ocjenu 1", () => {
    expect(percent(5, 0)).toBe(0);
    expect(autoGrade(5, 0)).toBe(1);
  });
});

describe("effectiveGrade — ručna ocjena ima prednost", () => {
  it("override pobjeđuje automatsku ocjenu", () => {
    expect(effectiveGrade(0, 100, 5)).toBe(5);
    expect(effectiveGrade(100, 100, 1)).toBe(1);
  });

  it("null override → automatska ocjena", () => {
    expect(effectiveGrade(90, 100, null)).toBe(5);
    expect(effectiveGrade(50, 100, null)).toBe(2);
  });

  it("undefined override → automatska ocjena", () => {
    expect(effectiveGrade(90, 100, undefined)).toBe(5);
    expect(effectiveGrade(10, 100, undefined)).toBe(1);
  });

  it("uvijek vraća broj (i kad je max = 0)", () => {
    const grade = effectiveGrade(0, 0, null);
    expect(typeof grade).toBe("number");
    expect(grade).toBe(1);
    expect(effectiveGrade(0, 0, undefined)).toBe(1);
  });
});
