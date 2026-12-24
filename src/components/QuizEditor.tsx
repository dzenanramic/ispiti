"use client";

import { useRef, useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Loader2,
  Play,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { clsx } from "clsx";
import { saveQuizAction } from "@/app/actions/quizzes";
import { startQuizSessionAction } from "@/app/actions/sessions";
import { generateQuizFromFileAction } from "@/app/actions/ai-import";
import { parseQuestions, countBlanks, renumberBlankLabels, duplicateTextKey } from "@/lib/parse-questions";
import {
  MAX_OPTION_LENGTH,
  MAX_OPTIONS,
  MAX_PAIR_SIDE_LENGTH,
  MAX_PAIRS,
  MAX_POINTS,
  MAX_PROMPT_LENGTH,
  MAX_QUESTIONS,
  MAX_TEXT_ANSWER_LENGTH,
  optionLetter,
} from "@/lib/quiz-limits";
import { DurationOptions } from "@/components/DurationOptions";
import { QuestionPoints } from "@/components/QuestionPoints";
import { DEFAULT_DURATION_SECONDS } from "@/lib/durations";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_FILES } from "@/lib/upload-limit";
import type { QuestionInput, QuestionType } from "@/lib/types";
import type { AiQuizMeta } from "@/lib/ai-quiz";

type EditorQuestion = Omit<QuestionInput, "points"> & {
  key: string;
  /**
   * Sadržaj polja za bodove: po dijelu kod pitanja s dijelovima, inače ukupno.
   * Ukupni bodovi se računaju iz ovoga (`totalPointsOf`).
   */
  unitPoints: string;
  /** Praznine koje je nastavnik sam izabrao (samo za `cloze_multi` uz AI prijedlog). */
  pickedBlanks?: number[];
};

type ClassOption = { id: string; name: string };

type InitialQuiz = {
  id: string;
  classId: string | null;
  title: string;
  lesson: string;
  questions: QuestionInput[];
  locked?: boolean;
};

const TYPE_LABELS: Record<QuestionType, string> = {
  single: "Jedan tačan odgovor",
  tf: "Tačno / Netačno",
  cloze: "Dopuna (ponuđene riječi)",
  cloze_multi: "Hadis / tekst — više praznina",
  matching: "Povezivanje parova",
  ordering: "Poredaj po redoslijedu",
  text: "Pisani odgovor (ocjenjuje nastavnik)",
};

const PART_POINTS_LABELS: Partial<Record<QuestionType, string>> = {
  cloze_multi: "Bodova po praznini",
  matching: "Bodova po paru",
  ordering: "Bodova po stavci",
};

// Primjer koji stoji u samom polju: pokazuje sva tri tipa pitanja.
export const IMPORT_EXAMPLE = `1. Koji su osnovni dijelovi hadisa?
A) Isnad i matn
B) Sened i šerh
C) Matn i tefsir
Tačno: A

2. Hadis je riječ, djelo ili odobrenje Poslanika.
Tačno: T

3. Lanac prenosilaca naziva se _____.
Riječi: isnad, matn, šerh, tefsir
Tačno: isnad

4. Dopuni hadis o nijjetu.
„Zaista se djela vrednuju prema _____ (1), i zaista svakom čovjeku pripada ono
što je _____ (2), a čija hidžra bude radi materijalne dobiti koju želi
_____ (3).“
Riječi: zanijetio, namjerama, iselio, ostvariti, dobiti
Praznine: namjerama; zanijetio; ostvariti

5. Poveži arapski izraz s prijevodom.
1) إِذَا لَقِيتَهُ فَسَلِّمْ عَلَيْهِ = Kada ga sretneš, nazovi mu selam.
2) وَإِذَا دَعَاكَ فَأَجِبْهُ = Kada te pozove, odazovi mu se.
3) وَإِذَا مَاتَ فَاتَّبِعْهُ = Kada umre, isprati mu dženazu.`;

function makeKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);
}

function pluralBs(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return few;
  return many;
}

/** Broj dijelova koji se zasebno boduju, ili null za pitanja bez dijelova. */
function partCount(q: Omit<QuestionInput, "points">): number | null {
  if (q.type === "cloze_multi") return countBlanks(q.prompt);
  if (q.type === "matching") return q.pairs?.length ?? 0;
  if (q.type === "ordering") return q.options.length;
  return null;
}

/** Ukupni bodovi pitanja, ili null dok u polju nije cijeli broj od 1 naviše. */
function totalPointsOf(q: EditorQuestion): number | null {
  const unit = Number(q.unitPoints);
  if (!Number.isInteger(unit) || unit < 1) return null;
  return unit * (partCount(q) ?? 1);
}

function identityOrder(length: number): number[] {
  return Array.from({ length }, (_, i) => i);
}

/** Pitanje iz baze, AI prijedloga ili šablona u oblik koji koristi editor. */
function toEditorQuestion(input: QuestionInput, key: string): EditorQuestion {
  const { points, ...question } = input;
  let { options, correct } = question;

  if (question.type === "ordering") {
    // U editoru su stavke poredane tačnim redoslijedom.
    const order = Array.isArray(correct) ? correct : [];
    const isPermutation =
      order.length === options.length &&
      new Set(order).size === order.length &&
      order.every((value) => options[value] !== undefined);
    if (isPermutation) options = order.map((value) => question.options[value]);
    correct = identityOrder(options.length);
  } else if (question.type === "text" && typeof correct !== "string") {
    correct = "";
  }

  const parts = partCount({ ...question, options, correct });
  let unit = points ?? 1;
  if (parts !== null) {
    // Stari zbir koji nije djeljiv brojem dijelova vraća se na 1 po dijelu.
    unit = points && parts > 0 && points % parts === 0 ? points / parts : 1;
  }

  return { ...question, options, correct, key, unitPoints: String(unit) };
}

function blankQuestion(type: QuestionType = "single"): EditorQuestion {
  const base = { key: makeKey(), type, prompt: "", unitPoints: "1" };
  if (type === "tf") {
    return { ...base, options: [], correct: true };
  }
  if (type === "cloze_multi") {
    return { ...base, options: ["", "", "", ""], correct: [] };
  }
  if (type === "matching") {
    return {
      ...base,
      options: [],
      correct: true,
      pairs: [
        { left: "", right: "" },
        { left: "", right: "" },
        { left: "", right: "" },
      ],
    };
  }
  if (type === "ordering") {
    return { ...base, options: ["", "", ""], correct: identityOrder(3) };
  }
  if (type === "text") {
    return { ...base, options: [], correct: "" };
  }
  return { ...base, options: ["", "", "", ""], correct: 0 };
}

function withCorrect(q: EditorQuestion, correct: number): EditorQuestion {
  // Nastavnik je sam izabrao odgovor, pa AI oznaka više ne važi.
  return { ...q, correct, needsReview: false };
}

/** Odgovor nije određen (-1 ili indeks van opcija), pa se ne može potvrditi. */
function isUnresolved(q: EditorQuestion): boolean {
  // Kod redoslijeda je odgovor sam poredak, a pisani odgovor ocjenjuje nastavnik.
  if (q.type === "matching" || q.type === "ordering" || q.type === "text") return false;
  if (q.type === "tf") return typeof q.correct !== "boolean";

  const valid = (value: unknown) =>
    typeof value === "number" && value >= 0 && value < q.options.length;

  if (q.type === "cloze_multi") {
    const answers = Array.isArray(q.correct) ? q.correct : [];
    const blanks = countBlanks(q.prompt);
    return (
      blanks === 0 ||
      !Array.from({ length: blanks }, (_, i) => answers[i]).every(valid)
    );
  }

  return !valid(q.correct);
}

/** Greška za jedno pitanje ili null ako se može sačuvati. */
function questionError(question: EditorQuestion, index: number): string | null {
  return contentError(question, index) ?? pointsError(question, index);
}

function pointsError(question: EditorQuestion, index: number): string | null {
  const total = totalPointsOf(question);
  if (total === null) {
    return `Pitanje ${index + 1}: upiši bodove kao cijeli broj od 1 do ${MAX_POINTS}.`;
  }
  if (total > MAX_POINTS) {
    return `Pitanje ${index + 1}: ukupno bodova je ${total}, a najviše je ${MAX_POINTS}.`;
  }
  return null;
}

function contentError(question: EditorQuestion, index: number): string | null {
  const label = `Pitanje ${index + 1}`;
  if (!question.prompt.trim()) return `${label}: tekst je obavezan.`;

  // Dopuni bez praznine se pri čuvanju dodaje " _____".
  const promptLength =
    question.prompt.trim().length +
    (question.type === "cloze" && !/_{2,}/.test(question.prompt) ? 6 : 0);
  if (promptLength > MAX_PROMPT_LENGTH) {
    return `${label}: tekst pitanja je predug (najviše ${MAX_PROMPT_LENGTH} znakova).`;
  }

  if (question.type === "tf") {
    if (typeof question.correct !== "boolean") {
      return `${label}: izaberi Tačno ili Netačno.`;
    }
    return null;
  }

  if (question.type === "matching") {
    const pairs = (question.pairs ?? []).map((pair) => ({
      left: pair.left.trim(),
      right: pair.right.trim(),
    }));
    if (pairs.length < 2) {
      return `${label}: povezivanje traži najmanje dva para.`;
    }
    if (pairs.length > MAX_PAIRS) {
      return `${label}: najviše ${MAX_PAIRS} parova za povezivanje.`;
    }
    if (pairs.some((pair) => !pair.left || !pair.right)) {
      return `${label}: popuni obje strane svakog para.`;
    }
    if (
      pairs.some(
        (pair) => pair.left.length > MAX_PAIR_SIDE_LENGTH || pair.right.length > MAX_PAIR_SIDE_LENGTH,
      )
    ) {
      return `${label}: stavka u paru je preduga (najviše ${MAX_PAIR_SIDE_LENGTH} znakova).`;
    }
    const lefts = new Set(pairs.map((pair) => duplicateTextKey(pair.left)));
    if (lefts.size !== pairs.length) {
      return `${label}: dvije stavke s lijeve strane su iste.`;
    }
    const rights = new Set(pairs.map((pair) => duplicateTextKey(pair.right)));
    if (rights.size !== pairs.length) {
      return `${label}: dvije stavke s desne strane su iste.`;
    }
    return null;
  }

  if (question.type === "text") {
    const answer = typeof question.correct === "string" ? question.correct.trim() : "";
    if (answer.length > MAX_TEXT_ANSWER_LENGTH) {
      return `${label}: uzorni odgovor je predug (najviše ${MAX_TEXT_ANSWER_LENGTH} znakova).`;
    }
    return null;
  }

  const options = question.options.map((option) => option.trim());

  if (question.type === "ordering") {
    if (options.length < 2) {
      return `${label}: redoslijed traži najmanje dvije stavke.`;
    }
    if (options.length > MAX_OPTIONS) {
      return `${label}: najviše ${MAX_OPTIONS} stavki.`;
    }
    if (options.some((option) => !option)) {
      return `${label}: popuni sve stavke ili obriši praznu.`;
    }
    if (options.some((option) => option.length > MAX_OPTION_LENGTH)) {
      return `${label}: stavka je preduga (najviše ${MAX_OPTION_LENGTH} znakova).`;
    }
    if (new Set(options.map(duplicateTextKey)).size !== options.length) {
      return `${label}: dvije stavke su iste.`;
    }
    return null;
  }

  if (options.length < 2) {
    return `${label}: potrebne su najmanje dvije opcije.`;
  }
  if (options.length > MAX_OPTIONS) {
    return `${label}: najviše ${MAX_OPTIONS} opcija.`;
  }
  if (options.some((option) => !option)) {
    return `${label}: popuni sve opcije ili obriši praznu.`;
  }
  if (options.some((option) => option.length > MAX_OPTION_LENGTH)) {
    return `${label}: opcija je preduga (najviše ${MAX_OPTION_LENGTH} znakova).`;
  }

  if (question.type === "cloze_multi") {
    const blanks = countBlanks(question.prompt);
    if (blanks < 2) {
      return `${label}: tekst treba najmanje dvije praznine (_____).`;
    }
    if (blanks > MAX_OPTIONS) {
      return `${label}: najviše ${MAX_OPTIONS} praznina.`;
    }
    const answers = Array.isArray(question.correct) ? question.correct : [];
    if (answers.length !== blanks) {
      return `${label}: ima ${blanks} praznina, a ${answers.length} odgovora.`;
    }
    for (let blankIndex = 0; blankIndex < blanks; blankIndex += 1) {
      const answer = answers[blankIndex];
      if (typeof answer !== "number" || answer < 0 || answer >= options.length) {
        return `${label}: za prazninu ${blankIndex + 1} izaberi riječ.`;
      }
    }
    if (answers.length !== new Set(answers).size) {
      return `${label}: ista riječ je tačna za dvije praznine.`;
    }
    return null;
  }

  if (
    typeof question.correct !== "number" ||
    question.correct < 0 ||
    question.correct >= options.length
  ) {
    return `${label}: označi tačan odgovor.`;
  }

  return null;
}

function uploadTooBig(files: File[], text = ""): string | null {
  const total = files.reduce(
    (sum, file) => sum + file.size,
    new Blob([text]).size,
  );
  if (total <= MAX_UPLOAD_BYTES) return null;
  const toMb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1).replace(".", ",");
  return `Sadržaj ima ukupno ${toMb(total)} MB, a dozvoljeno je najviše ${toMb(MAX_UPLOAD_BYTES)} MB. Ukloni neki fajl ili skrati tekst.`;
}

function questionDomId(key: string): string {
  return `question-${key}`;
}

/** Skroluje do pitanja i prebacuje fokus na njegovu karticu. */
function scrollToQuestion(key: string) {
  requestAnimationFrame(() => {
    const card = document.getElementById(questionDomId(key));
    card?.scrollIntoView({ behavior: "smooth", block: "start" });
    card?.focus({ preventScroll: true });
  });
}

export function QuizEditor({
  initial,
  classes,
  initialClassId,
  initialError,
  aiEnabled = true,
}: {
  initial: InitialQuiz | null;
  classes: ClassOption[];
  initialClassId: string | null;
  initialError?: string | null;
  aiEnabled?: boolean;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(initial?.title ?? "");
  const [lesson, setLesson] = useState(initial?.lesson ?? "");
  const [classId, setClassId] = useState(
    initial?.classId ?? initialClassId ?? "",
  );
  const [duration, setDuration] = useState(DEFAULT_DURATION_SECONDS);
  const [savedId, setSavedId] = useState<string | null>(initial?.id ?? null);
  const [pendingIntent, setPendingIntent] = useState<"save" | "start" | null>(
    null,
  );
  const [questions, setQuestions] = useState<EditorQuestion[]>(
    initial
      ? initial.questions.map((question, index) =>
          toEditorQuestion(question, `initial-${index}`),
        )
      : [blankQuestion("single")],
  );
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importedCount, setImportedCount] = useState<number | null>(null);
  const [saving, startSaving] = useTransition();
  const [aiFiles, setAiFiles] = useState<File[]>([]);
  const [aiText, setAiText] = useState("");
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiNotice, setAiNotice] = useState<{
    text: string;
    hadReview: boolean;
  } | null>(null);
  const [skippedTasks, setSkippedTasks] = useState<AiQuizMeta["skippedTasks"]>([]);
  /** Pitanje na koje se odnosi trenutna greška. */
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const reviewCursor = useRef<string | null>(null);
  const [aiPending, startAi] = useTransition();
  const aiFileRef = useRef<HTMLInputElement>(null);

  function updateQuestion(index: number, next: EditorQuestion) {
    if (next.key === errorKey) {
      setError(null);
      setErrorKey(null);
    }
    setQuestions((current) =>
      current.map((question, i) => (i === index ? next : question)),
    );
  }

  function changeType(index: number, type: QuestionType) {
    const previous = questions[index];
    // Bodovi ostaju samo unutar iste vrste (po dijelu ili ukupno).
    const samePointsKind =
      Boolean(PART_POINTS_LABELS[previous.type]) === Boolean(PART_POINTS_LABELS[type]);
    const question = samePointsKind ? previous : { ...previous, unitPoints: "1" };
    // Nepotvrđeno AI pitanje ne smije promjenom tipa tiho dobiti zadani odgovor
    // („Tačno" ili A): odgovor postaje neodređen (-1), a oznaka ostaje.
    if (type === "tf") {
      updateQuestion(index, {
        ...question,
        type,
        options: [],
        correct: question.needsReview ? -1 : true,
        pairs: [],
      });
      return;
    }
    if (type === "matching") {
      updateQuestion(index, {
        ...question,
        type,
        options: [],
        correct: true,
        pairs:
          question.pairs && question.pairs.length >= 2
            ? question.pairs
            : [
                { left: "", right: "" },
                { left: "", right: "" },
                { left: "", right: "" },
              ],
      });
      return;
    }
    if (type === "ordering") {
      const items =
        question.options.length >= 2 ? question.options : ["", "", ""];
      updateQuestion(index, {
        ...question,
        type,
        options: items,
        correct: identityOrder(items.length),
        pairs: [],
        pickedBlanks: [],
      });
      return;
    }
    if (type === "text") {
      updateQuestion(index, {
        ...question,
        type,
        options: [],
        correct: "",
        pairs: [],
        pickedBlanks: [],
      });
      return;
    }
    const options =
      type === "cloze_multi"
        ? [...question.options, "", "", "", ""].slice(0, Math.max(4, question.options.length))
        : question.options.length >= 2
          ? question.options
          : ["", "", "", ""];
    const correct =
      type === "cloze_multi"
        ? Array.from({ length: countBlanks(question.prompt) }, () => -1)
        : typeof question.correct === "number"
          ? question.correct
          : Array.isArray(question.correct) ||
              typeof question.correct === "string" ||
              question.needsReview
            ? -1
            : 0;
    updateQuestion(index, {
      ...question,
      type,
      options,
      correct,
      pairs: [],
      pickedBlanks: [],
    });
  }

  function move(index: number, direction: -1 | 1) {
    setQuestions((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function removeQuestion(index: number) {
    if (!window.confirm(`Obrisati pitanje ${index + 1}?`)) return;
    setQuestions((current) => current.filter((_, i) => i !== index));
  }

  function setOption(qIndex: number, oIndex: number, value: string) {
    const question = questions[qIndex];
    const options = question.options.map((option, i) => (i === oIndex ? value : option));
    updateQuestion(qIndex, { ...question, options });
  }

  function addOption(qIndex: number) {
    const question = questions[qIndex];
    if (question.options.length >= MAX_OPTIONS) return;
    updateQuestion(qIndex, {
      ...question,
      options: [...question.options, ""],
    });
  }

  function removeOption(qIndex: number, oIndex: number) {
    const question = questions[qIndex];
    if (question.options.length <= 2) return;
    const options = question.options.filter((_, i) => i !== oIndex);

    if (Array.isArray(question.correct)) {
      // Više praznina: shift indekse; praznina koja je pokazivala na obrisanu
      // opciju ostaje prazna (-1) da nastavnik ponovo izabere.
      const correct = question.correct.map((value) => {
        if (value === oIndex) return -1;
        return value > oIndex ? value - 1 : value;
      });
      updateQuestion(qIndex, { ...question, options, correct });
      return;
    }

    const current = typeof question.correct === "number" ? question.correct : -1;
    let correct = current;
    // Obrisan tačan odgovor: nastavnik mora ponovo izabrati.
    if (oIndex === current) correct = -1;
    else if (oIndex < current) correct = current - 1;
    updateQuestion(qIndex, { ...question, options, correct });
  }

  /** Stavke redoslijeda: poredak u editoru je tačan odgovor. */
  function setOrderingItems(qIndex: number, items: string[]) {
    updateQuestion(qIndex, {
      ...questions[qIndex],
      options: items,
      correct: identityOrder(items.length),
    });
  }

  function moveOrderingItem(qIndex: number, itemIndex: number, direction: -1 | 1) {
    const items = [...questions[qIndex].options];
    const target = itemIndex + direction;
    if (target < 0 || target >= items.length) return;
    [items[itemIndex], items[target]] = [items[target], items[itemIndex]];
    setOrderingItems(qIndex, items);
  }

  /** Uskladi broj odgovora sa brojem praznina u tekstu, bez gubljenja unosa. */
  function syncBlankAnswers(qIndex: number, prompt: string): void {
    const question = questions[qIndex];
    const length = countBlanks(prompt);
    const current = Array.isArray(question.correct) ? question.correct : [];
    const correct = Array.from(
      { length },
      (_, index) => current[index] ?? -1,
    );
    // Ako se broj praznina promijeni, ranije izabrane se više ne poklapaju.
    const pickedBlanks =
      length === countBlanks(question.prompt) ? question.pickedBlanks : [];
    updateQuestion(qIndex, { ...question, prompt, correct, pickedBlanks });
  }

  function setBlankAnswer(qIndex: number, blankIndex: number, optionIndex: number) {
    const question = questions[qIndex];
    const current = Array.isArray(question.correct) ? [...question.correct] : [];
    while (current.length <= blankIndex) current.push(-1);
    // Ista riječ ne može stati u dvije praznine.
    const duplicate = current.indexOf(optionIndex);
    if (duplicate !== -1 && duplicate !== blankIndex) current[duplicate] = -1;
    current[blankIndex] = optionIndex;

    // AI oznaka nestaje tek kad je nastavnik sam popunio svaku prazninu.
    const picked = new Set(question.pickedBlanks);
    if (optionIndex >= 0) picked.add(blankIndex);
    else picked.delete(blankIndex);
    const allPicked = Array.from(
      { length: countBlanks(question.prompt) },
      (_, i) => picked.has(i) && current[i] >= 0,
    ).every(Boolean);

    updateQuestion(qIndex, {
      ...question,
      correct: current,
      pickedBlanks: [...picked],
      needsReview: question.needsReview && !allPicked,
    });
  }

  function setPair(qIndex: number, pairIndex: number, side: "left" | "right", value: string) {
    const question = questions[qIndex];
    const pairs = (question.pairs ?? []).map((pair, i) =>
      i === pairIndex ? { ...pair, [side]: value } : pair,
    );
    updateQuestion(qIndex, { ...question, pairs });
  }

  function addPair(qIndex: number) {
    const question = questions[qIndex];
    const pairs = question.pairs ?? [];
    if (pairs.length >= MAX_PAIRS) return;
    updateQuestion(qIndex, {
      ...question,
      pairs: [...pairs, { left: "", right: "" }],
    });
  }

  function removePair(qIndex: number, pairIndex: number) {
    const question = questions[qIndex];
    const pairs = (question.pairs ?? []).filter((_, i) => i !== pairIndex);
    if (pairs.length < 2) return;
    updateQuestion(qIndex, { ...question, pairs });
  }

  function movePair(qIndex: number, pairIndex: number, direction: -1 | 1) {
    const question = questions[qIndex];
    const pairs = [...(question.pairs ?? [])];
    const target = pairIndex + direction;
    if (target < 0 || target >= pairs.length) return;
    [pairs[pairIndex], pairs[target]] = [pairs[target], pairs[pairIndex]];
    updateQuestion(qIndex, { ...question, pairs });
  }

  /** Pitanja koja ostaju kad se uvezena dodaju na postojeća. */
  function meaningfulQuestions(current: EditorQuestion[]): EditorQuestion[] {
    // Početno prazno pitanje ne treba ostati uz uvezena.
    return current.filter(
      (question) =>
        question.prompt.trim() ||
        (question.type === "text" && String(question.correct).trim()) ||
        (question.type !== "tf" && question.options.some((option) => option.trim())),
    );
  }

  function applyImport(mode: "append" | "replace") {
    const result = parseQuestions(importText);

    const kept = mode === "replace" ? 0 : meaningfulQuestions(questions).length;
    if (kept + result.questions.length > MAX_QUESTIONS) {
      setImportErrors([
        ...result.errors,
        `Kviz može imati najviše ${MAX_QUESTIONS} pitanja, a ovim uvozom bi ih bilo ${kept + result.questions.length}. Skrati tekst i pokušaj ponovo.`,
      ]);
      setImportedCount(null);
      return;
    }

    setImportErrors(result.errors);
    setImportedCount(result.questions.length);

    if (result.questions.length === 0) return;

    const imported = result.questions.map((question) =>
      toEditorQuestion(question, makeKey()),
    );

    if (mode === "replace") setAiNotice(null);
    setQuestions((current) =>
      mode === "replace" ? imported : [...meaningfulQuestions(current), ...imported],
    );
    // Odbijena pitanja ostaju u polju, da ih nastavnik ispravi bez prekucavanja.
    setImportText(result.rejected.join("\n\n"));
    if (result.errors.length === 0) setImportOpen(false);
  }

  function validate(): { message: string; key?: string } | null {
    if (!classId) return { message: "Izaberi razred kojem pripada kviz." };
    if (title.trim().length < 3) {
      return { message: "Naziv kviza mora imati najmanje 3 znaka." };
    }
    if (questions.length === 0) return { message: "Dodaj najmanje jedno pitanje." };
    if (questions.length > MAX_QUESTIONS) {
      return { message: `Kviz može imati najviše ${MAX_QUESTIONS} pitanja.` };
    }

    for (let index = 0; index < questions.length; index += 1) {
      const question = questions[index];
      const message =
        questionError(question, index) ??
        (question.needsReview
          ? `Pitanje ${index + 1}: potvrdi AI odgovor ili ga promijeni.`
          : null);
      if (message) return { message, key: question.key };
    }

    return null;
  }

  function showError(message: string, key?: string) {
    setError(message);
    setErrorKey(key ?? null);
    setPendingIntent(null);
    if (key) scrollToQuestion(key);
    else window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function goToNextReview() {
    const start = questions.findIndex((q) => q.key === reviewCursor.current);
    const ordered = [...questions.slice(start + 1), ...questions.slice(0, start + 1)];
    const next = ordered.find((q) => q.needsReview);
    if (!next) return;
    reviewCursor.current = next.key;
    scrollToQuestion(next.key);
  }

  function save(intent: "save" | "start") {
    setError(null);
    setErrorKey(null);
    setPendingIntent(intent);
    const validation = validate();
    if (validation) {
      showError(validation.message, validation.key);
      return;
    }

    const payload = {
      id: savedId ?? undefined,
      classId,
      title: title.trim(),
      lesson: lesson.trim(),
      start: intent === "start",
      durationSeconds: duration,
      questions: questions.map((question) => {
        const prompt =
          question.type === "cloze" && !/_{2,}/.test(question.prompt)
            ? `${question.prompt.trim()} _____`
            : question.prompt.trim();
        // Provjera iznad garantuje da su bodovi upisani.
        const points = totalPointsOf(question) ?? undefined;

        if (question.type === "tf") {
          return {
            type: question.type,
            prompt,
            points,
            options: [] as string[],
            correct: question.correct,
            pairs: [],
          };
        }

        if (question.type === "matching") {
          return {
            type: question.type,
            prompt,
            points,
            options: [] as string[],
            correct: true,
            pairs: (question.pairs ?? []).map((pair) => ({
              left: pair.left.trim(),
              right: pair.right.trim(),
            })),
          };
        }

        if (question.type === "ordering") {
          return {
            type: question.type,
            prompt,
            points,
            options: question.options.map((option) => option.trim()),
            correct: identityOrder(question.options.length),
            pairs: [],
          };
        }

        if (question.type === "text") {
          return {
            type: question.type,
            prompt,
            points,
            options: [] as string[],
            correct: typeof question.correct === "string" ? question.correct.trim() : "",
            pairs: [],
          };
        }

        return {
          type: question.type,
          prompt,
          points,
          options: question.options.map((option) => option.trim()),
          correct: Array.isArray(question.correct)
            ? question.correct
            : Number(question.correct),
          pairs: [],
        };
      }),
    };

    startSaving(async () => {
      const result = await saveQuizAction(payload);
      if (!result.ok) {
        const number = /^Pitanje (\d+):/.exec(result.error)?.[1];
        showError(result.error, number ? questions[Number(number) - 1]?.key : undefined);
        return;
      }

      setSavedId(result.id);

      if (result.sessionId) {
        router.push(`/teacher/sessions/${result.sessionId}`);
        router.refresh();
        return;
      }

      if (result.sessionError) {
        router.replace(
          `/teacher/quizzes/${result.id}?error=${encodeURIComponent(
            `Kviz je sačuvan, ali test nije otvoren: ${result.sessionError}`,
          )}`,
        );
        return;
      }

      router.push("/teacher/quizzes");
      router.refresh();
    });
  }

  function addAiFiles(selected: File[]) {
    const room = Math.max(0, MAX_UPLOAD_FILES - aiFiles.length);
    const next = [...aiFiles, ...selected.slice(0, room)];
    const dropped = selected.slice(room);
    setAiFiles(next);
    setAiError(
      dropped.length > 0
        ? `Možeš odjednom ubaciti najviše ${MAX_UPLOAD_FILES} fajlova. Nisu dodani: ${dropped.map((file) => file.name).join(", ")}.`
        : uploadTooBig(next),
    );
  }

  function runAiImport() {
    setAiError(null);

    const formData = new FormData();
    aiFiles.forEach((file) => formData.append("file", file));
    if (aiText.trim()) formData.set("text", aiText.trim());

    if (aiFiles.length === 0 && !aiText.trim()) {
      setAiError("Ubaci dokument ili PDF, ili zalijepi tekst pitanja.");
      return;
    }

    const sizeError = uploadTooBig(aiFiles, aiText.trim());
    if (sizeError) {
      setAiError(sizeError);
      return;
    }

    const hasContent =
      title.trim().length > 0 || questions.some((question) => question.prompt.trim());
    if (
      hasContent &&
      !window.confirm(
        "AI predlog će zamijeniti trenutni unos u editoru. Nastaviti?",
      )
    ) {
      return;
    }

    startAi(async () => {
      let result: Awaited<ReturnType<typeof generateQuizFromFileAction>>;
      try {
        result = await generateQuizFromFileAction(formData);
      } catch (cause) {
        // Preusmjeravanje (npr. istekla prijava) mora proći dalje.
        unstable_rethrow(cause);
        setAiError(
          "Slanje nije uspjelo. Provjeri internet vezu i pokušaj ponovo. Unos u editoru je sačuvan.",
        );
        return;
      }
      if (!result.ok) {
        setAiError(result.error);
        return;
      }

      setTitle(result.draft.title);
      setLesson(result.draft.lesson);
      setQuestions(
        result.draft.questions.map((question, index) =>
          toEditorQuestion(question, `ai-${index}-${makeKey()}`),
        ),
      );
      setError(null);
      setErrorKey(null);
      setImportOpen(false);
      reviewCursor.current = null;
      setSkippedTasks(result.meta.skippedTasks);

      const parts = [
        `AI je pripremio ${result.draft.questions.length} ${pluralBs(
          result.draft.questions.length,
          "pitanje",
          "pitanja",
          "pitanja",
        )} iz „${result.meta.sourceName}“.`,
      ];
      if (result.meta.truncated) {
        parts.push("Dokument je skraćen na prvih 60.000 znakova.");
      }
      setAiNotice({
        text: parts.join(" "),
        hadReview: result.draft.questions.some((question) => question.needsReview),
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  const reviewCount = questions.filter((question) => question.needsReview).length;

  const totalPoints = questions.reduce(
    (sum, question) => sum + (totalPointsOf(question) ?? 0),
    0,
  );
  // Pisani odgovor traži više vremena od izbora među ponuđenim.
  const estimatedMinutes = questions.reduce(
    (sum, question) => sum + (question.type === "text" ? 3 : 0.8),
    0,
  );

  return (
    <div className="page-enter mx-auto max-w-3xl">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link
            href="/teacher/quizzes"
            className="text-xs font-semibold text-muted transition-colors ease-out hover:text-ink"
          >
            ← Kvizovi
          </Link>
          <h1 className="mt-1 text-[2rem]">
            {initial ? "Uredi kviz" : "Novi kviz"}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {questions.length} {pluralBs(questions.length, "pitanje", "pitanja", "pitanja")} ·{" "}
            {totalPoints} {pluralBs(totalPoints, "bod", "boda", "bodova")} · oko{" "}
            {Math.max(1, Math.ceil(estimatedMinutes))} min
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/teacher/quizzes" className="btn btn-secondary">
            Odustani
          </Link>
          {initial?.locked ? (
            <form action={startQuizSessionAction}>
              <input type="hidden" name="quizId" value={initial.id} />
              <input type="hidden" name="classId" value={classId} />
              <input type="hidden" name="duration" value={duration} />
              <input
                type="hidden"
                name="fallback"
                value={`/teacher/quizzes/${initial.id}`}
              />
              <button
                type="submit"
                disabled={!classId}
                className="btn btn-primary"
              >
                <Play className="h-4 w-4" />
                Otvori test
              </button>
            </form>
          ) : (
            <>
              <button
                type="button"
                onClick={() => save("save")}
                disabled={saving || aiPending}
                className="btn btn-secondary"
              >
                {saving && pendingIntent === "save" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                {saving && pendingIntent === "save" ? "Čuvam…" : "Sačuvaj"}
              </button>
              <button
                type="button"
                onClick={() => save("start")}
                disabled={saving || aiPending}
                className="btn btn-primary"
              >
                {saving && pendingIntent === "start" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                {saving && pendingIntent === "start"
                  ? "Otvaram…"
                  : "Sačuvaj i otvori test"}
              </button>
            </>
          )}
        </div>
      </div>

      {!initial ? (
        aiEnabled ? (
        <div className="mb-5 surface clip-reveal p-4">
          <div>
            <h2 className="section-title">Ubaci test — AI pripremi pitanja</h2>
            <p className="mt-0.5 max-w-[62ch] text-xs leading-relaxed text-muted">
              Za arapski najbolje rezultate daju Word dokument (.docx) ili
              zalijepljen tekst, jer je arapski iz PDF-a često oštećen. AI
              predlaže do {MAX_QUESTIONS} pitanja i tačne odgovore, a ti ih
              pregledaš prije čuvanja.
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Verzija s odgovorima (ključ) daje bolje rezultate.
            </p>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <div>
              <span className="label">Word dokument (preporučeno) ili PDF</span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => aiFileRef.current?.click()}
                  className="btn btn-secondary"
                >
                  <Upload className="h-4 w-4" />
                  {aiFiles.length > 0 ? "Dodaj još fajlova" : "Izaberi fajlove"}
                </button>
                <input
                  ref={aiFileRef}
                  type="file"
                  multiple
                  accept=".docx,.txt,.md,.pdf"
                  className="sr-only"
                  onChange={(event) => {
                    const selected = event.target.files
                      ? Array.from(event.target.files)
                      : [];
                    // Da se isti fajl može ponovo izabrati nakon uklanjanja.
                    event.target.value = "";
                    addAiFiles(selected);
                  }}
                />
                <span className="min-w-0 max-w-[16rem] truncate font-sans text-xs text-muted">
                  {aiFiles.length > 0
                    ? `${aiFiles.length} ${aiFiles.length === 1 ? "fajl" : "fajla"} izabrano`
                    : ".docx, .txt, .md, .pdf · do 3,5 MB"}
                </span>
                {aiFiles.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAiFiles([]);
                      setAiError(null);
                      if (aiFileRef.current) aiFileRef.current.value = "";
                    }}
                    className="link"
                  >
                    Ukloni
                  </button>
                ) : null}
              </div>
              {aiFiles.length > 0 ? (
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {aiFiles.map((file, i) => (
                    <li
                      key={`${file.name}-${i}`}
                      className="flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 font-sans text-[11px] text-muted"
                    >
                      <span className="max-w-[10rem] truncate">{file.name}</span>
                      <button
                        type="button"
                        aria-label={`Ukloni ${file.name}`}
                        onClick={() => {
                          setAiFiles((current) => current.filter((_, j) => j !== i));
                          setAiError(null);
                        }}
                        className="link"
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <div>
              <label htmlFor="ai-text" className="label">
                Ili zalijepi tekst
              </label>
              <textarea
                id="ai-text"
                value={aiText}
                onChange={(event) => setAiText(event.target.value)}
                rows={8}
                dir="auto"
                className="textarea min-h-[10rem] text-xs"
                placeholder="Zalijepi pitanja ili tekst lekcije…"
              />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-[52ch] text-[0.72rem] leading-relaxed text-muted">
              Ako dokument nema odgovore, AI ih predlaže i označava za
              provjeru. Ništa se ne čuva dok ne pritisneš „Sačuvaj“. Dokument
              se šalje AI servisu samo radi izrade predloga.
            </p>
            <button
              type="button"
              onClick={runAiImport}
              disabled={aiPending}
              className="btn btn-primary"
            >
              {aiPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {aiPending ? "AI čita…" : "AI pripremi test"}
            </button>
          </div>

          {aiError ? (
            <p
              role="alert"
              className="mt-3 rounded-sm bg-pencil-wash px-3 py-2 text-xs text-pencil"
            >
              {aiError}
            </p>
          ) : null}
        </div>
        ) : (
          <div className="mb-5 rounded-sm bg-ink-wash px-4 py-3 text-sm leading-relaxed text-ink-soft">
            AI uvoz nije podešen na serveru. Ručni unos i šablonski uvoz rade
            normalno. Administrator može dodati <code>DEEPSEEK_API_KEY</code> u
            Vercel.
          </div>
        )
      ) : null}

      {aiNotice ? (
        <div className="pulse-once mb-4 rounded-sm bg-forest-wash px-4 py-2.5 text-sm leading-relaxed text-forest-deep">
          <p>{aiNotice.text}</p>
          {aiNotice.hadReview ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <p role="status">
                {reviewCount > 0
                  ? `Za provjeru je ostalo: ${reviewCount}.`
                  : "Svi AI prijedlozi su potvrđeni."}
              </p>
              {reviewCount > 0 ? (
                <button
                  type="button"
                  onClick={goToNextReview}
                  className="btn btn-secondary !min-h-8 !py-1 text-xs"
                >
                  Sljedeće pitanje za provjeru
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {skippedTasks.length > 0 ? (
        <section
          aria-labelledby="skipped-tasks-title"
          className="mb-4 rounded-sm bg-pencil-wash px-4 py-2.5 text-sm leading-relaxed text-pencil"
        >
          <div className="flex items-start justify-between gap-3">
            <h2 id="skipped-tasks-title" className="text-sm font-semibold">
              Zadaci koji nisu uvezeni
            </h2>
            <button
              type="button"
              onClick={() => setSkippedTasks([])}
              className="btn btn-ghost !min-h-8 !p-1"
              aria-label="Zatvori spisak zadataka koji nisu uvezeni"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <ul className="mt-1 space-y-1">
            {skippedTasks.map((item, i) => (
              <li key={i} className="break-words">
                <bdi className="font-semibold">{item.task}</bdi>: {item.reason}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {initial?.locked ? (
        <div className="mb-4 flex items-start gap-2 rounded-sm bg-ink-wash px-3.5 py-2.5 text-sm text-ink-soft">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Ovaj kviz je već korišten u testu. Izmjene nisu dozvoljene da bi
            historija rezultata ostala tačna — duplikuj kviz i mijenjaj kopiju.
          </span>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className={clsx(
            "mb-4 flex items-start gap-2 rounded-sm bg-pencil-wash px-3.5 py-2.5 text-sm text-pencil",
            // Ostaje vidljivo i kad se skroluje do pitanja.
            errorKey && "sticky top-16 z-10 lg:top-3",
          )}
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="surface mb-5 p-4">
        <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr]">
          <div>
            <label htmlFor="title" className="label">
              Naziv kviza
            </label>
            <input
              id="title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              className="input"
              placeholder="npr. Uvod u hadiske znanosti"
              dir="auto"
            />
          </div>
          <div>
            <label htmlFor="lesson" className="label">
              Lekcija (opciono)
            </label>
            <input
              id="lesson"
              value={lesson}
              onChange={(event) => setLesson(event.target.value)}
              className="input"
              placeholder="npr. Lekcija 1 — definicija"
              dir="auto"
            />
          </div>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-[1.4fr_1fr]">
          <div>
            <label htmlFor="classId" className="label">
              Razred
            </label>
            <select
              id="classId"
              value={classId}
              onChange={(event) => setClassId(event.target.value)}
              className="select"
              disabled={Boolean(initial?.locked) || classes.length === 0}
            >
              <option value="">Izaberi razred</option>
              {classes.map((cls) => (
                <option key={cls.id} value={cls.id}>
                  {cls.name}
                </option>
              ))}
            </select>
            {classes.length === 0 ? (
              <p className="mt-1 text-[0.72rem] leading-relaxed text-muted">
                Prvo dodaj odjeljenje, pa se vrati na kviz.{" "}
                <Link href="/teacher/classes" className="link">
                  Otvori odjeljenja
                </Link>
              </p>
            ) : (
              <p className="mt-1 text-[0.72rem] leading-relaxed text-muted">
                Kviz se pokreće samo u ovom razredu. Za drugi razred napravi
                kopiju.
              </p>
            )}
          </div>
          <div>
            <label htmlFor="duration" className="label">
              Trajanje testa
            </label>
            <select
              id="duration"
              value={duration}
              onChange={(event) => setDuration(Number(event.target.value))}
              className="select"
            >
              <DurationOptions />
            </select>
            <p className="mt-1 text-[0.72rem] leading-relaxed text-muted">
              Tajmer kreće tek kad pritisneš „Počni“ u testu.
            </p>
          </div>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="font-sans text-xs text-muted">
          Zadano je 1 bod po pitanju, praznini, paru ili stavci. Bodove možeš
          promijeniti ispod svakog pitanja.
        </p>
        <button
          type="button"
          onClick={() => setImportOpen((open) => !open)}
          className="link"
        >
          {importOpen ? "Zatvori uvoz iz teksta" : "Uvezi pitanja iz teksta"}
        </button>
      </div>

          {importOpen ? (
        <div className="mb-5 surface clip-reveal p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="section-title">Uvoz pitanja iz teksta</h2>
              <p className="mt-0.5 text-xs text-muted">
                Prazan red razdvaja pitanja. Primjer šablona je ispod.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="btn btn-ghost !p-1"
              aria-label="Zatvori uvoz"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <label htmlFor="quiz-import" className="label !mb-0">
              Pitanja
            </label>
            <button
              type="button"
              onClick={() => setImportText(IMPORT_EXAMPLE)}
              className="link self-start sm:self-auto"
            >
              Upiši primjer u polje
            </button>
          </div>

          <textarea
            id="quiz-import"
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
            rows={8}
            className="textarea mt-1.5 text-xs"
            placeholder={IMPORT_EXAMPLE}
            dir="auto"
            aria-describedby="quiz-import-help"
          />
          <p
            id="quiz-import-help"
            className="mt-1.5 text-[0.72rem] leading-relaxed text-muted"
          >
            Svako pitanje počinje brojem. Opcije napiši kao A), B), C) i dodaj
            red Tačno: A. Za tačno/netačno napiši Tačno: T ili Tačno: N. Za
            dopunu stavi _____ u pitanje, navedi Riječi: a, b, c i napiši red
            Tačno: a. Za tekst sa više praznina stavi _____ (1), _____ (2)…
            i napiši red Praznine: riječ1; riječ2; … — redom po prazninama.
            Za povezivanje napiši parove kao 1) arap. izraz = prijevod, svaki
            u svom redu (najviše parova po pitanju: {MAX_PAIRS}).
          </p>

          {importErrors.length > 0 ? (
            <ul className="mt-2 space-y-1 text-xs text-pencil">
              {importErrors.map((issue) => (
                <li key={issue}>• {issue}</li>
              ))}
            </ul>
          ) : null}
          {importedCount !== null && (importedCount > 0 || importErrors.length === 0) ? (
            <p className="pulse-once mt-2 text-xs text-forest">
              Uvezeno pitanja: {importedCount}.
              {importErrors.length > 0
                ? " U polju su ostala samo pitanja s greškom — ispravi ih pa pritisni „Dodaj pitanja“."
                : null}
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => applyImport("append")}
              className="btn btn-primary"
              disabled={!importText.trim()}
            >
              Dodaj pitanja
            </button>
            <button
              type="button"
              onClick={() => applyImport("replace")}
              className="btn btn-secondary"
              disabled={!importText.trim()}
            >
              Zamijeni sva pitanja
            </button>
          </div>
        </div>
      ) : null}

      <div className="space-y-5">
        {questions.map((question, index) => (
          <div
            key={question.key}
            id={questionDomId(question.key)}
            role="group"
            aria-label={`Pitanje ${index + 1}`}
            tabIndex={-1}
            className="surface scroll-mt-36 p-4 sm:p-5 lg:scroll-mt-24"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="w-7 font-data text-sm font-semibold text-muted">
                {index + 1}
              </span>

              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={question.type}
                  onChange={(event) =>
                    changeType(index, event.target.value as QuestionType)
                  }
                  className="select !w-auto !py-1.5 text-xs !pr-7"
                  aria-label={`Tip pitanja ${index + 1}`}
                >
                  {(Object.keys(TYPE_LABELS) as QuestionType[]).map((type) => (
                    <option key={type} value={type}>
                      {TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => move(index, -1)}
                  disabled={index === 0}
                  className="btn btn-ghost !min-h-8 !p-1.5"
                  aria-label={`Pomjeri pitanje ${index + 1} gore`}
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => move(index, 1)}
                  disabled={index === questions.length - 1}
                  className="btn btn-ghost !min-h-8 !p-1.5"
                  aria-label={`Pomjeri pitanje ${index + 1} dolje`}
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removeQuestion(index)}
                  disabled={questions.length === 1}
                  className="btn btn-ghost !min-h-8 !p-1.5 hover:text-pencil"
                  aria-label={`Obriši pitanje ${index + 1}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {question.needsReview ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-sm bg-pencil-wash px-3 py-2 text-xs font-semibold text-pencil">
                <span className="flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {isUnresolved(question)
                    ? "AI nije odredio odgovor. Izaberi tačan odgovor."
                    : "AI prijedlog, provjeri odgovor."}
                </span>
                {isUnresolved(question) ? null : (
                  <button
                    type="button"
                    onClick={() => {
                      updateQuestion(index, { ...question, needsReview: false });
                      // Dugme nestaje, pa fokus ostaje na kartici.
                      document.getElementById(questionDomId(question.key))?.focus({
                        preventScroll: true,
                      });
                    }}
                    className="btn btn-secondary !min-h-8 !py-1 text-xs"
                    aria-label={`Odgovor je tačan, pitanje ${index + 1}`}
                  >
                    Odgovor je tačan
                  </button>
                )}
              </div>
            ) : null}

            <textarea
              aria-label={`Tekst pitanja ${index + 1}`}
              value={question.prompt}
              onChange={(event) => {
                if (question.type === "cloze_multi") {
                  syncBlankAnswers(index, event.target.value);
                } else {
                  updateQuestion(index, { ...question, prompt: event.target.value });
                }
              }}
              rows={question.type === "cloze_multi" ? 5 : question.type === "cloze" ? 3 : 2}
              className="textarea mt-3"
              dir="auto"
              placeholder={
                question.type === "cloze_multi"
                  ? "Tekst hadisa sa prazninama: _____ (1) … _____ (2) …"
                  : question.type === "matching"
                    ? "Uputa, npr. Poveži arapski izraz s prijevodom."
                    : question.type === "ordering"
                      ? "Uputa, npr. Poredaj dijelove dove po redoslijedu."
                    : question.type === "cloze"
                      ? "Tekst sa _____ na mjestu praznine…"
                      : "Tekst pitanja…"
              }
            />

            {question.type === "cloze_multi" ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[0.72rem] text-muted">
                <span>
                  Praznine:{" "}
                  <strong className="text-ink">{countBlanks(question.prompt)}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Odgovoreno:{" "}
                  <strong className="text-ink">
                    {(Array.isArray(question.correct) ? question.correct : []).filter(
                      (value) => value >= 0,
                    ).length}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updateQuestion(index, {
                      ...question,
                      prompt: renumberBlankLabels(question.prompt),
                    })
                  }
                  className="ml-auto font-semibold text-forest hover:text-forest-deep"
                >
                  Pobroji praznine (1), (2)…
                </button>
              </div>
            ) : null}

            {question.type === "tf" ? (
              <div className="mt-3 flex gap-2">
                {[true, false].map((value) => (
                  <button
                    key={String(value)}
                    type="button"
                    onClick={() =>
                      updateQuestion(index, {
                        ...question,
                        correct: value,
                        needsReview: false,
                      })
                    }
                    aria-pressed={question.correct === value}
                    className={clsx(
                      "flex-1 rounded-sm border px-4 py-2.5 text-sm font-semibold transition-colors",
                      question.correct === value
                        ? "border-forest bg-forest-wash text-forest-deep"
                        : "border-rule bg-lift text-muted hover:border-forest",
                    )}
                  >
                    {value ? "Tačno" : "Netačno"}
                  </button>
                ))}
              </div>
            ) : question.type === "matching" ? (
              <div className="mt-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-[0.72rem] font-semibold text-muted">
                    Parovi — učenik na testu ne vidi ovaj redoslijed desno
                  </p>
                </div>
                <div className="space-y-2">
                  {(question.pairs ?? []).map((pair, pairIndex) => (
                    <div key={pairIndex} className="flex items-start gap-2">
                      <span className="mt-2 grid h-6 w-6 shrink-0 place-items-center border border-rule bg-paper font-data text-[0.7rem] text-muted">
                        {pairIndex + 1}
                      </span>
                      <input
                        value={pair.left}
                        onChange={(event) =>
                          setPair(index, pairIndex, "left", event.target.value)
                        }
                        className="input"
                        dir="auto"
                        placeholder="Lijevo — npr. arapski izraz"
                        aria-label={`Pitanje ${index + 1}, par ${pairIndex + 1}, lijevo`}
                      />
                      <span className="mt-2.5 text-muted" aria-hidden="true">
                        =
                      </span>
                      <input
                        value={pair.right}
                        onChange={(event) =>
                          setPair(index, pairIndex, "right", event.target.value)
                        }
                        className="input"
                        dir="auto"
                        placeholder="Desno — npr. prijevod"
                        aria-label={`Pitanje ${index + 1}, par ${pairIndex + 1}, desno`}
                      />
                      <div className="flex flex-col">
                        <button
                          type="button"
                          onClick={() => movePair(index, pairIndex, -1)}
                          disabled={pairIndex === 0}
                          className="btn btn-ghost !min-h-7 !p-1"
                          aria-label={`Pomjeri pitanje ${index + 1}, par ${pairIndex + 1}, gore`}
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => movePair(index, pairIndex, 1)}
                          disabled={pairIndex === (question.pairs ?? []).length - 1}
                          className="btn btn-ghost !min-h-7 !p-1"
                          aria-label={`Pomjeri pitanje ${index + 1}, par ${pairIndex + 1}, dolje`}
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => removePair(index, pairIndex)}
                        disabled={(question.pairs ?? []).length <= 2}
                        className="btn btn-ghost !min-h-7 !p-1 hover:text-pencil"
                        aria-label={`Obriši pitanje ${index + 1}, par ${pairIndex + 1}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                {(question.pairs ?? []).length < MAX_PAIRS ? (
                  <button
                    type="button"
                    onClick={() => addPair(index)}
                    className="mt-2 text-xs font-semibold text-forest hover:text-forest-deep"
                  >
                    + Dodaj par
                  </button>
                ) : null}
              </div>
            ) : question.type === "text" ? (
              <div className="mt-3">
                <label htmlFor={`model-${question.key}`} className="label">
                  Uzorni odgovor (vidi samo nastavnik)
                </label>
                <textarea
                  id={`model-${question.key}`}
                  value={typeof question.correct === "string" ? question.correct : ""}
                  onChange={(event) =>
                    updateQuestion(index, { ...question, correct: event.target.value })
                  }
                  rows={3}
                  maxLength={MAX_TEXT_ANSWER_LENGTH}
                  className="textarea"
                  dir="auto"
                  placeholder="Nije obavezno. Pomaže pri ocjenjivanju."
                />
              </div>
            ) : question.type === "ordering" ? (
              <div className="mt-3">
                <p className="mb-2 text-[0.72rem] font-semibold text-muted">
                  Stavke upiši tačnim redoslijedom. Učenik ih vidi izmiješane.
                </p>
                <div className="space-y-2">
                  {question.options.map((item, itemIndex) => (
                    <div key={itemIndex} className="flex items-center gap-2">
                      <span className="grid h-8 w-8 shrink-0 place-items-center border border-rule bg-paper font-data text-xs text-muted">
                        {itemIndex + 1}
                      </span>
                      <input
                        value={item}
                        onChange={(event) =>
                          setOrderingItems(
                            index,
                            question.options.map((value, i) =>
                              i === itemIndex ? event.target.value : value,
                            ),
                          )
                        }
                        className="input"
                        dir="auto"
                        placeholder={`Stavka ${itemIndex + 1}`}
                        aria-label={`Pitanje ${index + 1}, stavka ${itemIndex + 1}`}
                      />
                      <div className="flex flex-col">
                        <button
                          type="button"
                          onClick={() => moveOrderingItem(index, itemIndex, -1)}
                          disabled={itemIndex === 0}
                          className="btn btn-ghost !min-h-7 !p-1"
                          aria-label={`Pomjeri pitanje ${index + 1}, stavku ${itemIndex + 1}, gore`}
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveOrderingItem(index, itemIndex, 1)}
                          disabled={itemIndex === question.options.length - 1}
                          className="btn btn-ghost !min-h-7 !p-1"
                          aria-label={`Pomjeri pitanje ${index + 1}, stavku ${itemIndex + 1}, dolje`}
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setOrderingItems(
                            index,
                            question.options.filter((_, i) => i !== itemIndex),
                          )
                        }
                        disabled={question.options.length <= 2}
                        className="btn btn-ghost !min-h-7 !p-1 hover:text-pencil"
                        aria-label={`Obriši pitanje ${index + 1}, stavku ${itemIndex + 1}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                {question.options.length < MAX_OPTIONS ? (
                  <button
                    type="button"
                    onClick={() => setOrderingItems(index, [...question.options, ""])}
                    className="mt-2 text-xs font-semibold text-forest hover:text-forest-deep"
                  >
                    + Dodaj stavku
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="mt-3">
                <p className="mb-2 text-[0.72rem] font-semibold text-muted">
                  {question.type === "cloze_multi"
                    ? "Banka riječi — tačne i netačne, izmiješane"
                    : question.type === "cloze"
                      ? "Ponuđene riječi — označi tačnu"
                      : "Opcije — označi tačnu"}
                </p>
                <div className="space-y-2">
                  {question.options.map((option, optionIndex) => {
                    const selected =
                      question.type === "cloze_multi"
                        ? (Array.isArray(question.correct)
                            ? question.correct
                            : []
                          ).includes(optionIndex)
                        : question.correct === optionIndex;
                    return (
                      <div key={optionIndex} className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => updateQuestion(index, withCorrect(question, optionIndex))}
                          disabled={question.type === "cloze_multi"}
                          className={clsx(
                            "grid h-8 w-8 shrink-0 place-items-center border font-data text-xs transition-colors",
                            selected
                              ? "border-forest bg-forest text-paper"
                              : "border-rule bg-lift text-muted hover:border-forest",
                            question.type === "cloze_multi" &&
                              "cursor-default hover:border-rule",
                          )}
                          aria-label={
                            question.type === "cloze_multi"
                              ? `Tačne riječi se biraju dolje, po prazninama, pitanje ${index + 1}`
                              : `Označi ${optionLetter(optionIndex)} kao tačan odgovor, pitanje ${index + 1}`
                          }
                          aria-pressed={selected}
                          tabIndex={question.type === "cloze_multi" ? -1 : 0}
                        >
                          {selected ? "•" : optionLetter(optionIndex)}
                        </button>
                        <input
                          value={option}
                          onChange={(event) =>
                            setOption(index, optionIndex, event.target.value)
                          }
                          className="input"
                          dir="auto"
                          placeholder={
                            question.type === "cloze"
                              ? `Riječ ${optionIndex + 1}`
                              : `Opcija ${optionLetter(optionIndex)}`
                          }
                        />
                        <button
                          type="button"
                          onClick={() => removeOption(index, optionIndex)}
                          disabled={question.options.length <= 2}
                          className="btn btn-ghost !min-h-8 !p-1.5 hover:text-pencil"
                          aria-label={`Obriši opciju ${optionLetter(optionIndex)}, pitanje ${index + 1}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
                {question.options.length < MAX_OPTIONS ? (
                  <button
                    type="button"
                    onClick={() => addOption(index)}
                    className="mt-2 text-xs font-semibold text-forest hover:text-forest-deep"
                  >
                    + Dodaj opciju
                  </button>
                ) : null}

                {question.type === "cloze_multi" ? (
                  <div className="mt-4 border-t border-rule-soft pt-3">
                    <p className="mb-2 text-[0.72rem] font-semibold text-muted">
                      Tačna riječ za svaku prazninu — redom kako se pojavljuju u
                      tekstu
                    </p>
                    {countBlanks(question.prompt) === 0 ? (
                      <p className="text-xs text-pencil">
                        U tekstu još nema praznina. Napiši _____ na mjesta gdje
                        nedostaje riječ.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {Array.from({ length: countBlanks(question.prompt) }).map(
                          (_, blankIndex) => {
                            const answers = Array.isArray(question.correct)
                              ? question.correct
                              : [];
                            const selected = answers[blankIndex] ?? -1;
                            const usedElsewhere = answers.filter(
                              (value, i) => value >= 0 && i !== blankIndex,
                            );
                            return (
                              <div
                                key={blankIndex}
                                className="flex items-center gap-2"
                              >
                                <span className="grid h-8 w-8 shrink-0 place-items-center border border-rule bg-paper font-data text-xs text-muted">
                                  {blankIndex + 1}
                                </span>
                                <select
                                  aria-label={`Tačna riječ za prazninu ${blankIndex + 1}, pitanje ${index + 1}`}
                                  value={selected}
                                  onChange={(event) =>
                                    setBlankAnswer(
                                      index,
                                      blankIndex,
                                      Number(event.target.value),
                                    )
                                  }
                                  dir="auto"
                                  className="input"
                                >
                                  <option value={-1}>— izaberi riječ —</option>
                                  {question.options.map((option, optionIndex) => (
                                    <option
                                      key={optionIndex}
                                      value={optionIndex}
                                      disabled={
                                        !option.trim() ||
                                        usedElsewhere.includes(optionIndex)
                                      }
                                    >
                                      {option.trim() || `Opcija ${optionLetter(optionIndex)}`}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            );
                          },
                        )}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            )}

            <QuestionPoints
              label={PART_POINTS_LABELS[question.type] ?? "Bodovi"}
              ariaLabel={`${PART_POINTS_LABELS[question.type] ?? "Bodovi"}, pitanje ${index + 1}`}
              value={question.unitPoints}
              max={MAX_POINTS}
              total={
                PART_POINTS_LABELS[question.type]
                  ? `Ukupno bodova: ${totalPointsOf(question) ?? "?"}`
                  : undefined
              }
              onChange={(unitPoints) =>
                updateQuestion(index, { ...question, unitPoints })
              }
            />
          </div>
        ))}
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={() => setQuestions((current) => [...current, blankQuestion("single")])}
          disabled={questions.length >= MAX_QUESTIONS}
          className="btn btn-secondary w-full sm:w-auto"
        >
          <Plus className="h-4 w-4" />
          {questions.length >= MAX_QUESTIONS
            ? `Najviše ${MAX_QUESTIONS} pitanja`
            : "Dodaj pitanje"}
        </button>
        {initial?.locked ? (
          <form action={startQuizSessionAction}>
            <input type="hidden" name="quizId" value={initial.id} />
            <input type="hidden" name="classId" value={classId} />
            <input type="hidden" name="duration" value={duration} />
            <input
              type="hidden"
              name="fallback"
              value={`/teacher/quizzes/${initial.id}`}
            />
            <button
              type="submit"
              disabled={!classId}
              className="btn btn-primary w-full sm:w-auto"
            >
              <Play className="h-4 w-4" />
              Otvori test
            </button>
          </form>
        ) : (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <button
              type="button"
              onClick={() => save("save")}
              disabled={saving || aiPending}
              className="btn btn-secondary flex-1 sm:flex-none"
            >
              {saving && pendingIntent === "save" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              {saving && pendingIntent === "save" ? "Čuvam…" : "Sačuvaj"}
            </button>
            <button
              type="button"
              onClick={() => save("start")}
              disabled={saving || aiPending}
              className="btn btn-primary flex-1 sm:flex-none"
            >
              {saving && pendingIntent === "start" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4" />
              )}
              {saving && pendingIntent === "start"
                ? "Otvaram…"
                : "Sačuvaj i otvori test"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
