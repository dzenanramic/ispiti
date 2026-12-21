"use server";

import { requireUser } from "@/lib/guard";
import {
  extractTextFromUpload,
  generateQuizFromText,
  type AiQuizDraft,
  type AiQuizMeta,
} from "@/lib/ai-quiz";

export type AiImportResult =
  | { ok: true; draft: AiQuizDraft; meta: AiQuizMeta }
  | { ok: false; error: string };

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 10;
const MAX_IMPORTS_PER_HOUR = 30;
const IMPORT_WINDOW_MS = 60 * 60 * 1000;

// In-memory kvota po korisniku (30 pokušaja/sat) — bez vanjskog skladišta.
const attemptsByUser = new Map<string, number[]>();

function quotaExceeded(userId: string): boolean {
  const now = Date.now();
  const recent = (attemptsByUser.get(userId) ?? []).filter(
    (t) => now - t < IMPORT_WINDOW_MS,
  );
  if (recent.length >= MAX_IMPORTS_PER_HOUR) {
    attemptsByUser.set(userId, recent);
    return true;
  }
  recent.push(now);
  attemptsByUser.set(userId, recent);
  return false;
}

export async function generateQuizFromFileAction(
  formData: FormData,
): Promise<AiImportResult> {
  const user = await requireUser();

  const files = formData
    .getAll("file")
    .filter((f): f is File => f instanceof File && f.size > 0);
  const pasted = String(formData.get("text") ?? "").trim();

  let text = pasted;
  let sourceName = "zalijepljeni tekst";

  if (files.length > MAX_FILES) {
    return {
      ok: false,
      error: `Možeš odjednom ubaciti najviše ${MAX_FILES} fajlova.`,
    };
  }

  if (files.length > 0) {
    const tooBig = files.find((f) => f.size > MAX_FILE_BYTES);
    if (tooBig) {
      return {
        ok: false,
        error: `Fajl „${tooBig.name}“ je veći od 10 MB. Sažmi ga ili zalijepi tekst.`,
      };
    }
  }

  if (quotaExceeded(user.id)) {
    return {
      ok: false,
      error: "Previše AI uvozova u zadnjem satu (najviše 30). Pokušaj kasnije.",
    };
  }

  if (files.length > 0) {
    // Svaki fajl se posebno pročita, pa se tekstovi spajaju redom
    // — npr. dvije lekcije iz dva dokumenta. allSettled: jedan loš fajl
    // ne ruši nijedan drugi; ako prođu svi, greška je generička.
    const results = await Promise.allSettled(
      files.map(async (file) => {
        const extracted = await extractTextFromUpload(file);
        return { name: extracted.name, text: extracted.text };
      }),
    );
    const parts = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    for (const r of results) {
      if (r.status === "rejected") console.error("AI uvoz: čitanje fajla nije uspjelo", r.reason);
    }
    if (parts.length === 0) {
      return {
        ok: false,
        error: "Fajl nije moguće pročitati. Sačuvaj ga kao .docx ili PDF s tekstom.",
      };
    }
    const combined = parts
      .map((p) => `--- ${p.name} ---\n${p.text}`)
      .join("\n\n");
    text = pasted ? `${pasted}\n\n${combined}` : combined;
    sourceName =
      parts.length === 1
        ? parts[0].name
        : `${parts[0].name} (+${parts.length - 1})`;
  }

  if (!text.trim()) {
    return {
      ok: false,
      error: "Ubaci dokument ili PDF, ili zalijepi tekst pitanja.",
    };
  }

  try {
    return await generateQuizFromText(text, sourceName);
  } catch (error) {
    console.error("AI uvoz nije uspio", error);
    return {
      ok: false,
      error: "AI uvoz nije uspio. Pokušaj ponovo.",
    };
  }
}
