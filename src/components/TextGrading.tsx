"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setTextPointsAction } from "@/app/actions/grading";
import { isRtlText, pointWord } from "@/lib/format";

type Answer = {
  attemptId: string;
  studentName: string;
  text: string;
  points: number | null;
};

type Group = {
  questionId: string;
  number: number;
  prompt: string;
  model: string;
  max: number;
  answers: Answer[];
};

type Status = { state: "saving" | "saved" } | { state: "error"; message: string };

const keyOf = (questionId: string, attemptId: string) => `${questionId}:${attemptId}`;

function writtenClass(text: string): string {
  return `whitespace-pre-wrap break-words ${isRtlText(text) ? "font-arabic text-base" : ""}`;
}

/** Ručno bodovanje pisanih odgovora, grupisano po pitanju. */
export function TextGrading({
  sessionId,
  groups,
}: {
  sessionId: string;
  groups: Group[];
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  // Nesačuvani unosi po odgovoru; čuvanje jednog ne dira ostale.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Record<string, number>>({});
  const [statuses, setStatuses] = useState<Record<string, Status>>({});
  const inputs = useRef(new Map<string, HTMLInputElement>());

  const rows = groups.flatMap((group) =>
    group.answers.map((answer) => {
      const key = keyOf(group.questionId, answer.attemptId);
      return { key, points: saved[key] ?? answer.points };
    }),
  );
  const pendingCount = rows.filter((row) => row.points === null).length;

  function setStatus(key: string, status: Status) {
    setStatuses((current) => ({ ...current, [key]: status }));
  }

  function save(group: Group, attemptId: string, raw: string): boolean {
    const key = keyOf(group.questionId, attemptId);
    if (statuses[key]?.state === "saving") return false;
    const trimmed = raw.trim();
    const points = Number(trimmed);
    if (!/^\d+$/.test(trimmed) || points > group.max) {
      setStatus(key, {
        state: "error",
        message: `Unesi cijeli broj od 0 do ${group.max}.`,
      });
      return false;
    }

    setStatus(key, { state: "saving" });
    startTransition(async () => {
      try {
        const result = await setTextPointsAction({
          sessionId,
          attemptId,
          questionId: group.questionId,
          points,
        });
        if (!result.ok) {
          setStatus(key, { state: "error", message: result.error });
          return;
        }
        setSaved((current) => ({ ...current, [key]: points }));
        setDrafts((current) => {
          // Ako je nastavnik u međuvremenu kucao nešto drugo, to ostaje.
          if (current[key] !== undefined && current[key] !== raw) return current;
          const next = { ...current };
          delete next[key];
          return next;
        });
        setStatus(key, { state: "saved" });
        router.refresh();
      } catch {
        setStatus(key, {
          state: "error",
          message: "Nije moguće sačuvati bodove. Pokušaj ponovo.",
        });
      }
    });
    return true;
  }

  function focusNextPending(fromKey: string) {
    const from = rows.findIndex((row) => row.key === fromKey);
    const ordered = [...rows.slice(from + 1), ...rows.slice(0, from)];
    const next = ordered.find((row) => row.points === null);
    if (next) inputs.current.get(next.key)?.focus();
  }

  return (
    <section id="pregled" className="mt-8 scroll-mt-4">
      <div className="mb-4">
        <h2 className="section-title">Pisani odgovori za pregled</h2>
        <p className="mt-1 text-xs text-muted" aria-live="polite">
          {pendingCount > 0
            ? `Čeka pregled: ${pendingCount}. Enter čuva bodove i prelazi na sljedeći odgovor.`
            : rows.length > 0
              ? "Svi pisani odgovori su pregledani. Bodove možeš i naknadno promijeniti."
              : "Još nema predanih pisanih odgovora."}
        </p>
      </div>

      <div className="space-y-8">
        {groups.map((group) => (
          <div key={group.questionId}>
            <h3 className="text-sm">
              <span className="margin-num mr-2">P{group.number}</span>
              <span dir="auto" className="break-words">
                {group.prompt}
              </span>
              <span className="ml-2 text-xs font-normal text-muted">
                {group.max} {pointWord(group.max)}
              </span>
            </h3>
            {group.model.trim() !== "" ? (
              <div className="mt-2 bg-paper-deep px-3 py-2 text-sm">
                <p className="text-[0.7rem] font-semibold text-muted">Uzorni odgovor</p>
                <p dir="auto" className={writtenClass(group.model)}>
                  {group.model}
                </p>
              </div>
            ) : null}

            {group.answers.length === 0 ? (
              <p className="mt-2 text-xs text-muted">Nema predanih odgovora.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {group.answers.map((answer) => {
                  const key = keyOf(group.questionId, answer.attemptId);
                  const points = saved[key] ?? answer.points;
                  const value = drafts[key] ?? (points === null ? "" : String(points));
                  const dirty =
                    drafts[key] !== undefined &&
                    drafts[key].trim() !== String(points ?? "");
                  const status = statuses[key];
                  const saving = status?.state === "saving";

                  return (
                    <li
                      key={key}
                      className={
                        points === null
                          ? "surface break-inside-avoid p-3"
                          : "break-inside-avoid border-b border-rule-soft px-3 py-2 text-ink-soft"
                      }
                    >
                      <p className="text-xs font-semibold">
                        {answer.studentName}
                        {points === null ? (
                          <span className="ml-2 font-normal text-muted">čeka pregled</span>
                        ) : null}
                      </p>
                      <p dir="auto" className={`mt-1 text-sm ${writtenClass(answer.text)}`}>
                        {answer.text}
                      </p>
                      <p className="mt-1 hidden text-xs print:block">
                        Bodovi: {points ?? "?"}/{group.max}
                      </p>

                      <div className="mt-2 flex flex-wrap items-center gap-2 no-print">
                        <label className="flex items-center gap-1.5 text-xs text-muted">
                          Bodovi
                          <input
                            ref={(node) => {
                              if (node) inputs.current.set(key, node);
                              else inputs.current.delete(key);
                            }}
                            type="text"
                            inputMode="numeric"
                            enterKeyHint="next"
                            aria-label={`Bodovi za ${answer.studentName}, pitanje ${group.number}`}
                            aria-invalid={status?.state === "error" ? true : undefined}
                            className="input !w-16 text-center tabular-nums"
                            value={value}
                            onChange={(event) => {
                              const text = event.target.value;
                              setDrafts((current) => ({ ...current, [key]: text }));
                              if (!saving) {
                                setStatuses((current) => {
                                  const next = { ...current };
                                  delete next[key];
                                  return next;
                                });
                              }
                            }}
                            onKeyDown={(event) => {
                              if (event.key !== "Enter") return;
                              event.preventDefault();
                              // Nepromijenjen, već ocijenjen odgovor se ne čuva ponovo.
                              const ok =
                                (points !== null && !dirty) ||
                                save(group, answer.attemptId, value);
                              if (ok) focusNextPending(key);
                            }}
                          />
                          / {group.max}
                        </label>
                        {[0, group.max].map((quick) => (
                          <button
                            key={quick}
                            type="button"
                            className="btn btn-secondary min-w-11 !px-3 text-xs"
                            disabled={saving}
                            aria-label={`${quick} od ${group.max} za ${answer.studentName}`}
                            onClick={() => {
                              setDrafts((current) => ({
                                ...current,
                                [key]: String(quick),
                              }));
                              save(group, answer.attemptId, String(quick));
                            }}
                          >
                            {quick}
                          </button>
                        ))}
                        {dirty || points === null ? (
                          <button
                            type="button"
                            className="btn btn-primary text-xs"
                            disabled={saving || value.trim() === ""}
                            onClick={() => save(group, answer.attemptId, value)}
                          >
                            Sačuvaj
                          </button>
                        ) : null}
                        <span role="status" className="text-xs">
                          {status?.state === "saving" ? (
                            <span className="text-muted">Čuvam…</span>
                          ) : status?.state === "error" ? (
                            <span className="text-pencil">{status.message}</span>
                          ) : status?.state === "saved" && !dirty ? (
                            <span className="text-forest-deep">Sačuvano</span>
                          ) : null}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
