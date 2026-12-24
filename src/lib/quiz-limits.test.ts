import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateQuizFromText } from "@/lib/ai-quiz";
import { parseQuestions } from "@/lib/parse-questions";
import {
  MAX_LESSON_LENGTH,
  MAX_OPTIONS,
  MAX_PAIRS,
  MAX_QUESTIONS,
  MAX_TITLE_LENGTH,
  optionLetter,
} from "@/lib/quiz-limits";

beforeEach(() => {
  vi.stubEnv("DEEPSEEK_API_KEY", "test");
  vi.stubEnv("DEEPSEEK_BASE_URL", "http://ai.invalid");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Lažni AI servis: svaki poziv vraća sljedeći od zadatih sadržaja. */
async function importDraft(...contents: string[]) {
  const fetchMock = vi.fn();
  for (const content of contents) {
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { content } }] }));
  }
  vi.stubGlobal("fetch", fetchMock);
  const result = await generateQuizFromText("Dovoljno dug tekst dokumenta.\nTačno: A", "test");
  const requests = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body as string));
  return { result, requests };
}

const tf = (index: number) => ({ type: "tf", prompt: `Tvrdnja broj ${index}.`, correct: true });

describe("oznake opcija", () => {
  it("imaju slovo do najveće opcije, i 9–12", () => {
    const letters = Array.from({ length: MAX_OPTIONS }, (_, index) => optionLetter(index));
    expect(letters.join("")).toBe("ABCDEFGHIJKL");
  });
});

describe("AI uvoz i granice", () => {
  it("vraća najviše MAX_QUESTIONS pitanja; ponavljanja ne troše mjesto", async () => {
    const questions = [tf(0), ...Array.from({ length: MAX_QUESTIONS + 5 }, (_, i) => tf(i))];
    const { result } = await importDraft(JSON.stringify({ questions }));
    if (!result.ok) throw new Error(result.error);

    expect(result.draft.questions).toHaveLength(MAX_QUESTIONS);
    expect(result.draft.questions.at(-1)!.prompt).toBe(`Tvrdnja broj ${MAX_QUESTIONS - 1}.`);
  });

  it("predugačke stavke ne odbacuju predlog", async () => {
    const long = "x".repeat(2500);
    const options = Array.from({ length: 25 }, (_, i) => `${i} ${long}`);
    const { result } = await importDraft(
      JSON.stringify({
        title: long,
        lesson: long,
        questions: [
          { type: "single", prompt: long, options, correct: 0 },
          {
            type: "matching",
            prompt: "Poveži parove.",
            correct: true,
            pairs: Array.from({ length: 25 }, (_, i) => ({ left: `l${i} ${long}`, right: `d${i}` })),
          },
        ],
      }),
    );
    if (!result.ok) throw new Error(result.error);

    const [single, ...matching] = result.draft.questions;
    // Višak opcija se skraćuje, ali tačna ostaje; tekst se nikad ne skraćuje.
    expect(single!.options).toHaveLength(MAX_OPTIONS);
    expect(single!.options[single!.correct as number]).toBe(options[0]);
    expect(single!.prompt).toBe(long);
    expect(single!.needsReview).toBe(true);
    // Višak parova ide u dodatna pitanja, bez gubljenja.
    expect(matching.every((q) => q.pairs!.length >= 2 && q.pairs!.length <= MAX_PAIRS)).toBe(true);
    expect(matching.flatMap((q) => q.pairs!)).toHaveLength(25);
    expect(result.draft.title).toHaveLength(MAX_TITLE_LENGTH);
    expect(result.draft.lesson).toHaveLength(MAX_LESSON_LENGTH);
  });

  it("upit, ponovljeni upit i budžet tokena prate granice", async () => {
    const { requests } = await importDraft("", JSON.stringify({ questions: [tf(1)] }));
    const [first, retry] = requests.map((body) => body.messages[1].content as string);

    expect(first).toContain(`(najviše ${MAX_QUESTIONS})`);
    expect(first).toContain(`do ${MAX_PAIRS} parova`);
    expect(first).toContain(`najviše ${MAX_OPTIONS}.`);
    expect(retry).toContain(`(najviše ${MAX_QUESTIONS} pitanja)`);
    expect(retry).not.toContain("sa 5 pitanja");
    expect(requests.map((body) => body.max_tokens)).toEqual([32_000, 32_000]);
  });
});

describe("šablonski uvoz i granice", () => {
  const block = (count: number) =>
    `1. Pitanje?\n${Array.from({ length: count }, (_, i) => `${optionLetter(i)}) o${i}`).join("\n")}\nTačno: ${optionLetter(count - 1)}`;

  it("prima MAX_OPTIONS opcija, a jednu više odbija uz broj pitanja", () => {
    expect(parseQuestions(block(MAX_OPTIONS)).questions[0]!.correct).toBe(MAX_OPTIONS - 1);
    expect(parseQuestions(block(MAX_OPTIONS + 1)).errors).toEqual([
      `Pitanje 1: najviše opcija po pitanju: ${MAX_OPTIONS}.`,
    ]);
  });
});
