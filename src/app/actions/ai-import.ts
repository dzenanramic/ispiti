"use server";

import { requireUser } from "@/lib/guard";
import {
  extractTextFromUpload,
  generateQuizFromText,
  type AiQuizDraft,
  type AiQuizMeta,
} from "@/lib/ai-quiz";
import { MAX_UPLOAD_FILES, MAX_UPLOAD_TOTAL_BYTES } from "@/lib/quiz-limits";

export type AiImportResult =
  | { ok: true; draft: AiQuizDraft; meta: AiQuizMeta }
  | { ok: false; error: string };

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

  if (files.length > MAX_UPLOAD_FILES) {
    return {
      ok: false,
      error: `Možeš odjednom ubaciti najviše ${MAX_UPLOAD_FILES} fajlova.`,
    };
  }

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  if (totalBytes > MAX_UPLOAD_TOTAL_BYTES) {
    return {
      ok: false,
      error: `Fajlovi su ukupno veći od ${String(MAX_UPLOAD_TOTAL_BYTES / (1024 * 1024)).replace(".", ",")} MB. Ubaci manje fajlova ili zalijepi tekst.`,
    };
  }

  if (quotaExceeded(user.id)) {
    return {
      ok: false,
      error: "Previše AI uvozova u zadnjem satu (najviše 30). Pokušaj kasnije.",
    };
  }

  const unreadFiles: string[] = [];

  if (files.length > 0) {
    // Svaki fajl se posebno pročita, pa se tekstovi spajaju redom
    // — npr. dvije lekcije iz dva dokumenta. allSettled: jedan loš fajl
    // ne ruši nijedan drugi; nepročitani se prijavljuju nastavniku.
    const results = await Promise.allSettled(
      files.map(async (file) => {
        const extracted = await extractTextFromUpload(file);
        return { name: extracted.name, text: extracted.text };
      }),
    );
    const parts = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    results.forEach((r, i) => {
      if (r.status === "rejected") {
        console.error("AI uvoz: čitanje fajla nije uspjelo", r.reason);
        unreadFiles.push(files[i].name);
      }
    });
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
    const result = await generateQuizFromText(text, sourceName);
    if (!result.ok || unreadFiles.length === 0) return result;
    return {
      ...result,
      meta: {
        ...result.meta,
        skippedTasks: [
          ...result.meta.skippedTasks,
          ...unreadFiles.map((name) => ({
            task: name,
            reason: "Fajl nije moguće pročitati, pa njegov sadržaj nije uvezen.",
          })),
        ],
      },
    };
  } catch (error) {
    console.error("AI uvoz nije uspio", error);
    return {
      ok: false,
      error: "AI uvoz nije uspio. Pokušaj ponovo.",
    };
  }
}
