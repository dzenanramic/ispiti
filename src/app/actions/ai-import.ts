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

export async function generateQuizFromFileAction(
  formData: FormData,
): Promise<AiImportResult> {
  await requireUser();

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

    try {
      // Svaki fajl se posebno pročita, pa se tekstovi spajaju redom
      // — npr. dvije lekcije iz dva dokumenta.
      const parts = await Promise.all(
        files.map(async (file) => {
          const extracted = await extractTextFromUpload(file);
          return { name: extracted.name, text: extracted.text };
        }),
      );
      const combined = parts
        .map((p) => `--- ${p.name} ---\n${p.text}`)
        .join("\n\n");
      text = pasted ? `${pasted}\n\n${combined}` : combined;
      sourceName =
        parts.length === 1
          ? parts[0].name
          : `${parts[0].name} (+${parts.length - 1})`;
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Fajl nije moguće pročitati. Sačuvaj ga kao .docx ili PDF s tekstom.",
      };
    }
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
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "AI uvoz nije uspio. Pokušaj ponovo.",
    };
  }
}
