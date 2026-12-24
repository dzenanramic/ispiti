import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateQuizFromText } from "@/lib/ai-quiz";
import { parseQuestions } from "@/lib/parse-questions";

// Lažni AI servis: `fetch` je zamijenjen, pravi DeepSeek se nikad ne poziva.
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

async function importQuestions(questions: Record<string, unknown>[]) {
  const content = JSON.stringify({ questions });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ choices: [{ message: { content } }] })),
  );
  const result = await generateQuizFromText("Dovoljno dug tekst dokumenta.\nTačno: A", "test");
  if (!result.ok) throw new Error(result.error);
  return result;
}

async function importOne(question: Record<string, unknown>) {
  const result = await importQuestions([{ prompt: "Pitanje _____", ...question }]);
  return result.draft.questions[0]!;
}

describe("AI uvoz: neriješen odgovor ostaje neizabran i označen", () => {
  it.each([
    ["tf", "možda", []],
    ["tf", 1, []],
    ["single", "nešto drugo", ["a", "b"]],
    ["single", 7, ["a", "b"]],
    ["single", true, ["a", "b"]],
    ["cloze", -1, ["a", "b"]],
  ])("%s s odgovorom %j", async (type, correct, options) => {
    expect(await importOne({ type, correct, options })).toMatchObject({
      correct: -1,
      needsReview: true,
    });
  });

  it.each([
    ["premalo odgovora", [0]],
    ["nepoznata riječ", ["a", "x"]],
    ["ista riječ dvaput", [1, 1]],
    ["-1 od modela", [-1, -1]],
  ])("cloze_multi: %s", async (_name, correct) => {
    const question = await importOne({
      type: "cloze_multi",
      prompt: "Prva _____ (1), druga _____ (2).",
      options: ["a", "b", "c"],
      correct,
    });
    expect(question).toMatchObject({ correct: [-1, -1], needsReview: true });
  });
});

describe("AI uvoz: oznaka za provjeru", () => {
  const matching = {
    type: "matching",
    prompt: "Poveži parove.",
    correct: true,
    pairs: [
      { left: "a", right: "1" },
      { left: "b", right: "2" },
    ],
  };
  const multi = {
    type: "cloze_multi",
    prompt: "Prva _____ (1), druga _____ (2).",
    options: ["a", "b"],
    correct: [1, 0],
  };

  it.each([
    { type: "tf", correct: false },
    { type: "single", correct: 1, options: ["a", "b"] },
    { type: "cloze", correct: "b", options: ["a", "b"] },
    multi,
    matching,
  ])("$type prati needsReview od modela", async (question) => {
    expect((await importOne(question)).needsReview).toBeFalsy();
    const guessed = await importOne({ ...question, needsReview: true });
    expect(guessed.needsReview).toBe(true);
    expect(guessed.correct).not.toBe(-1);
  });

  it("broji označena pitanja", async () => {
    const { meta } = await importQuestions([
      { type: "tf", prompt: "Prvo pitanje", correct: true },
      { type: "tf", prompt: "Drugo pitanje", correct: "?" },
      { type: "tf", prompt: "Treće pitanje", correct: true, needsReview: true },
    ]);
    expect(meta.inferredAnswers).toBe(2);
  });

  // „3" se čita kao redni broj (od 1), iako postoji i opcija s tim tekstom.
  it("tekst koji je i redni broj i tekst druge opcije zadržava izbor i označava ga", async () => {
    const options = ["3", "4", "6"];
    // Opcije se miješaju, pa se poredi tekst izabrane opcije.
    const single = await importOne({ type: "single", correct: "3", options });
    expect(single.options[single.correct as number]).toBe("6");
    expect(single.needsReview).toBe(true);
    const question = await importOne({
      type: "cloze_multi",
      prompt: "Prva _____ (1), druga _____ (2).",
      options,
      correct: ["3", "1"],
    });
    const words = (question.correct as number[]).map((index) => question.options[index]);
    expect(words).toEqual(["6", "4"]);
    expect(question.needsReview).toBe(true);
  });

  it("ne označava kad redni broj i tekst vode na istu opciju", async () => {
    const question = await importOne({ type: "single", correct: "1", options: ["0", "1", "2"] });
    expect(question.options[question.correct as number]).toBe("1");
    expect(question.needsReview).toBeFalsy();
  });
});

it("šablonski uvoz ne označava pitanja", () => {
  const { questions } = parseQuestions("1. Tvrdnja.\nTačno: T\n\n2. Pitanje?\nA) a\nB) b\nTačno: B");
  expect(questions).toHaveLength(2);
  expect(questions.every((question) => !("needsReview" in question))).toBe(true);
});

describe("AI uvoz: text i ordering sa i bez ključa", () => {
  const questions = [
    { type: "text", prompt: "Objasni nijjet.", correct: "" },
    { type: "text", prompt: "Šta je sened?", correct: "Lanac prenosilaca" },
    { type: "ordering", prompt: "Poredaj.", options: ["a", "b"], correct: [0, 1] },
  ];

  async function flags(source: string) {
    const content = JSON.stringify({ questions });
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({ choices: [{ message: { content } }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await generateQuizFromText(source, "test");
    if (!result.ok) throw new Error(result.error);
    const body = JSON.parse(fetchMock.mock.calls[0]![1]!.body as string);
    return {
      flags: result.draft.questions.map((q) => Boolean(q.needsReview)),
      prompt: body.messages[1].content as string,
    };
  }

  it("bez ključa označava sve osim otvorenog pitanja bez odgovora", async () => {
    expect((await flags("Dovoljno dug tekst dokumenta.")).flags).toEqual([false, true, true]);
  });

  it("sa ključem prati model", async () => {
    expect((await flags("Dovoljno dug tekst dokumenta.\nTačno: A")).flags).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("upit sadrži nova pravila", async () => {
    const { prompt } = await flags("Dovoljno dug tekst dokumenta.");
    for (const part of [
      'OTVORENA PITANJA ("text")',
      'REDANJE ("ordering")',
      'BODOVI ("points")',
      "NE piši odgovor sam",
      "Bodovi iz naslova zadatka su uvijek mjerodavni",
      '"type": "text"',
      '"type": "ordering"',
    ]) {
      expect(prompt).toContain(part);
    }
    expect(prompt).not.toContain("redoslijedu preskoči");
  });
});
