"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Link2Off,
  Loader2,
  Lock,
  PencilLine,
  Play,
  Plus,
  RotateCcw,
  Square,
  Unlock,
  Users,
} from "lucide-react";
import { clsx } from "clsx";
import {
  closeSessionAction,
  extendSessionAction,
  releaseStudentDeviceAction,
  resetAttemptAction,
  setJoinLockAction,
  setManualScoreAction,
  startSessionAction,
} from "@/app/actions/sessions";
import { CopyButton } from "@/components/CopyButton";
import { StatusBadge } from "@/components/ui";
import { formatDateTime, formatDuration } from "@/lib/format";

type LiveAttempt = {
  id: string;
  status: string;
  score: number;
  answered: number;
  joinedAt: string;
  submittedAt: string | null;
  leftAt: string | null;
  leaveCount: number;
  submitReason: string | null;
  /** Pisani odgovori koji čekaju pregled. */
  pendingText?: number;
};

type LiveStudent = {
  id: string;
  name: string;
  /** Telefon je trajno vezan za ovo ime u odjeljenju. */
  deviceBound: boolean;
  deviceIp: string | null;
  attempt: LiveAttempt | null;
};

type LiveSession = {
  id: string;
  status: string;
  endsAt: string | null;
  durationSeconds: number;
  code: string;
  joinLocked: boolean;
  quizTitle: string;
  className: string;
  serverNow: number;
  maxPoints: number;
  questionCount: number;
  totalStudents: number;
};

type LiveData = {
  session: LiveSession;
  students: LiveStudent[];
};

export function SessionConsole({
  sessionId,
  joinUrl,
  qrDataUrl,
  initial,
  pendingText = 0,
}: {
  sessionId: string;
  joinUrl: string;
  qrDataUrl: string;
  initial: LiveData;
  /** Rezerva sa servera kad osvježeni podaci nemaju `pendingText`. */
  pendingText?: number;
}) {
  const [data, setData] = useState<LiveData>(initial);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [pendingReset, setPendingReset] = useState<string | null>(null);
  const [pendingManual, setPendingManual] = useState<string | null>(null);
  const [pendingRelease, setPendingRelease] = useState<string | null>(null);
  const [manualStudent, setManualStudent] = useState<LiveStudent | null>(null);
  const [manualValue, setManualValue] = useState("0");
  const [manualError, setManualError] = useState<string | null>(null);
  const [extendRejected, setExtendRejected] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/sessions/${sessionId}/live`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("live");
      const next = (await response.json()) as LiveData;
      setData(next);
      setOffset(next.session.serverNow - Date.now());
      setError(null);
    } catch {
      setError("Veza je prekinuta. Pokušavam ponovo…");
    }
  }, [sessionId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- polling spoljnog izvora
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 2000);
    const onVisibilityChange = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  const { session, students } = data;
  const joined = students.filter((student) => student.attempt);
  const submitted = students.filter(
    (student) => student.attempt?.status === "submitted",
  );

  const liveHasPending = students.some(
    (student) => student.attempt?.pendingText !== undefined,
  );
  const pendingReview = liveHasPending
    ? students.reduce((total, student) => total + (student.attempt?.pendingText ?? 0), 0)
    : pendingText;

  const endsAtMs = session.endsAt ? new Date(session.endsAt).getTime() : null;
  const remainingMs = endsAtMs
    ? Math.max(0, endsAtMs - (now + offset))
    : null;
  const remainingSeconds = remainingMs !== null ? Math.ceil(remainingMs / 1000) : null;

  function run(action: () => Promise<void>) {
    if (pending) return;
    startTransition(async () => {
      try {
        await action();
        await load();
      } catch {
        setError("Akcija nije uspjela. Osvježi stranicu i pokušaj ponovo.");
      }
    });
  }

  function start() {
    run(() => startSessionAction(sessionId));
  }

  function close() {
    if (
      !window.confirm(
        "Završiti test? Učenici više ne mogu odgovarati, a svi pokušaji se zaključavaju.",
      )
    ) {
      return;
    }
    run(() => closeSessionAction(sessionId));
  }

  function extend() {
    run(async () => {
      const result = await extendSessionAction(sessionId, 60);
      setExtendRejected(!result.ok);
    });
  }

  function toggleJoinLock() {
    run(() => setJoinLockAction(sessionId, !session.joinLocked));
  }

  function enterManualScore(student: LiveStudent) {
    setManualStudent(student);
    setManualValue("0");
    setManualError(null);
  }

  function confirmManualScore() {
    if (!manualStudent) return;
    const score = Number(manualValue.trim().replace(",", "."));
    if (
      !Number.isInteger(score) ||
      score < 0 ||
      score > session.maxPoints
    ) {
      setManualError(
        `Unesi cijeli broj od 0 do ${session.maxPoints}.`,
      );
      return;
    }

    const student = manualStudent;
    setManualStudent(null);
    setPendingManual(student.id);
    startTransition(async () => {
      try {
        await setManualScoreAction(sessionId, student.id, score);
        await load();
      } catch {
        setError("Nije moguće upisati rezultat.");
      } finally {
        setPendingManual(null);
      }
    });
  }

  useEffect(() => {
    if (!manualStudent) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setManualStudent(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [manualStudent]);

  function resetAttempt(attemptId: string, name: string) {
    if (!window.confirm(`Poništiti pokušaj za ${name}? Učenik može ponovo ući.`)) {
      return;
    }
    setPendingReset(attemptId);
    startTransition(async () => {
      try {
        await resetAttemptAction(attemptId);
        await load();
      } catch {
        setError("Nije moguće poništiti pokušaj.");
      } finally {
        setPendingReset(null);
      }
    });
  }

  function releaseDevice(student: LiveStudent) {
    const message =
      session.status === "closed"
        ? `Osloboditi uređaj za ${student.name}? Historija ovog testa ostaje sačuvana.`
        : student.attempt
          ? `Osloboditi uređaj za ${student.name}? Poništava se i pokušaj u ovom testu, pa učenik može ponovo izabrati ime.`
          : `Osloboditi uređaj za ${student.name}? Učenik će moći ponovo izabrati ime na ovom telefonu.`;

    if (!window.confirm(message)) return;

    setPendingRelease(student.id);
    startTransition(async () => {
      try {
        await releaseStudentDeviceAction(sessionId, student.id);
        await load();
      } catch {
        setError("Nije moguće osloboditi uređaj.");
      } finally {
        setPendingRelease(null);
      }
    });
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <div className="space-y-8">
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="section-title">Ulaz za učenike</h2>
            {session.joinLocked ? (
              <span className="text-xs text-pencil">ulaz zaključan</span>
            ) : null}
          </div>

          <div className="surface flex justify-center p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={qrDataUrl}
              alt={`QR kod za test ${session.code}`}
              className="h-44 w-44"
              width={176}
              height={176}
            />
          </div>

          <p className="mt-4 text-center text-xs text-muted">Kod za ulaz</p>
          <p className="mt-1 text-center font-data text-[2rem] font-semibold tracking-[0.12em] text-forest-deep">
            {session.code}
          </p>

          <div className="mt-4 bg-paper-deep px-3 py-2">
            <p className="break-all font-data text-xs text-muted">{joinUrl}</p>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <CopyButton
                value={joinUrl}
                className="inline-flex items-center gap-1 text-[0.72rem] font-semibold text-forest transition-colors ease-out hover:text-forest-deep"
              />
              <Link
                href={joinUrl}
                target="_blank"
                className="inline-flex items-center gap-1 text-[0.72rem] font-semibold text-muted transition-colors ease-out hover:text-ink"
              >
                Otvori <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          </div>

          <p className="mt-3 text-center text-[0.72rem] leading-relaxed text-muted">
            Učenici skeniraju kod ili otvore link, izaberu svoje ime i čekaju
            početak.
          </p>
        </section>

        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="section-title">Status</h2>
            <StatusBadge status={session.status} />
          </div>

          <dl className="grid grid-cols-2 gap-6">
            <div>
              <dt className="text-[0.7rem] text-muted">Ušlo</dt>
              <dd className="mt-0.5 font-data text-lg font-semibold tabular-nums">
                {joined.length}
                <span className="text-xs font-normal text-muted">
                  /{session.totalStudents}
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-[0.7rem] text-muted">Predalo</dt>
              <dd className="mt-0.5 font-data text-lg font-semibold tabular-nums">
                {submitted.length}
                <span className="text-xs font-normal text-muted">
                  /{joined.length}
                </span>
              </dd>
            </div>
          </dl>

          {session.status !== "closed" ? (
            <button
              type="button"
              onClick={toggleJoinLock}
              disabled={pending}
              className="btn btn-secondary mt-3 w-full !py-2 text-xs"
            >
              {session.joinLocked ? (
                <Unlock className="h-3.5 w-3.5" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
              {session.joinLocked ? "Otvori ulaz" : "Zaključaj ulaz"}
            </button>
          ) : null}

          {session.status === "lobby" ? (
            <div className="mt-4">
              <button
                type="button"
                onClick={start}
                disabled={pending || joined.length === 0}
                className="btn btn-primary w-full !py-3"
              >
                {pending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                Počni test
              </button>
              <p className="mt-2 text-center text-[0.72rem] text-muted">
                {joined.length === 0
                  ? "Sačekaj da se prvi učenik prijavi."
                  : "Tajmer kreće za sve u istom trenutku."}
              </p>
              <button
                type="button"
                onClick={close}
                disabled={pending}
                className="btn btn-danger mt-2 w-full !py-2 text-xs"
              >
                {pending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Square className="h-3 w-3" />
                )}
                Otkaži test
              </button>
            </div>
          ) : null}

          {session.status === "active" ? (
            <div className="mt-4">
              <div
                className={clsx(
                  "rounded-sm px-4 py-3 text-center",
                  remainingSeconds !== null && remainingSeconds <= 15
                    ? "bg-pencil-wash text-pencil"
                    : remainingSeconds !== null && remainingSeconds <= 60
                      ? "bg-ink-wash text-ink"
                      : "bg-forest-wash text-forest-deep",
                )}
              >
                <p className="text-[0.7rem] font-medium">
                  Preostalo
                </p>
                <p className="font-data text-3xl font-semibold tabular-nums">
                  {remainingSeconds !== null
                    ? formatDuration(remainingSeconds)
                    : "—"}
                </p>
              </div>

              {remainingSeconds === 0 ? (
                <p className="mt-2 text-center text-[0.72rem] font-semibold text-pencil">
                  {extendRejected
                    ? "Vrijeme je već isteklo — test nije produžen."
                    : "Vrijeme je isteklo — učenici mogu samo predati."}
                </p>
              ) : null}

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={extend}
                  disabled={pending || remainingSeconds === 0}
                  className="btn btn-secondary !px-2 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  +1 min
                </button>
                <button
                  type="button"
                  onClick={close}
                  disabled={pending}
                  className="btn btn-danger !px-2 text-xs"
                >
                  {pending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Square className="h-3 w-3" />
                  )}
                  Završi
                </button>
              </div>
            </div>
          ) : null}

          {session.status === "closed" ? (
            <div className="mt-4">
              {pendingReview > 0 ? (
                <p className="mb-3 rounded-sm bg-ink-wash px-3 py-2 text-xs text-ink">
                  Pisani odgovori čekaju pregled: {pendingReview}. Bodovi su do
                  tada privremeni.{" "}
                  <Link
                    href={`/teacher/sessions/${session.id}/results#pregled`}
                    className="link"
                  >
                    Pregledaj
                  </Link>
                </p>
              ) : null}
              <Link
                href={`/teacher/sessions/${session.id}/results`}
                className="btn btn-primary w-full"
              >
                <CheckCircle2 className="h-4 w-4" />
                Pogledaj rezultate
              </Link>
              <p className="mt-2 text-center text-[0.72rem] text-muted">
                Test je zaključan. Odgovori se više ne primaju.
              </p>
            </div>
          ) : null}
        </section>
      </div>

      <div className="space-y-5">
        {error ? (
          <div role="alert" className="flex items-center gap-2 rounded-sm bg-ink-wash px-3.5 py-2.5 text-xs text-ink">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        ) : null}

        <section>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="section-title">Učionica</h2>
              <p className="mt-0.5 text-xs text-muted">
                {session.className} · {session.quizTitle}
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs text-muted">
              <span className="inline-flex items-center gap-1">
                <Users className="h-3.5 w-3.5" />
                {joined.length}/{session.totalStudents}
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                {session.durationSeconds / 60} min
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[30rem] border-collapse text-sm">
              <thead>
                <tr className="border-b border-rule text-left text-[0.7rem] text-muted">
                  <th className="py-2 pl-4 pr-4 font-semibold">Učenik</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-center font-semibold">Odgovori</th>
                  <th className="px-3 py-2 text-center font-semibold">Bodovi</th>
                  <th className="w-10 px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {students.map((student) => {
                  const attempt = student.attempt;
                  const isSubmitted = attempt?.status === "submitted";
                  const isManual =
                    Boolean(attempt) &&
                    isSubmitted &&
                    attempt!.answered === 0 &&
                    attempt!.score > 0;
                  const leftTest = Boolean(attempt && attempt.leaveCount > 0);
                  const leftSubmitted = Boolean(isSubmitted && leftTest);
                  const leftWhileActive = leftTest && !isSubmitted;
                  return (
                    <tr
                      key={student.id}
                      className="border-b border-rule last:border-0"
                    >
                      <td className="px-4 py-2.5 font-medium">
                        <span className="block max-w-[13rem] truncate">
                          {student.name}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        {attempt ? (
                          <span
                            className={clsx(
                              "badge",
                              isManual
                                ? "text-muted"
                                : leftSubmitted || leftWhileActive
                                  ? "text-pencil"
                                  : isSubmitted
                                    ? "text-forest-deep"
                                    : "text-ink-soft",
                            )}
                            title={
                              leftTest
                                ? `Napustio test ${attempt.leaveCount}×${
                                    attempt.leftAt
                                      ? ` · zadnji put ${formatDateTime(attempt.leftAt)}`
                                      : ""
                                  }`
                                : undefined
                            }
                          >
                            {isManual
                              ? "ručno"
                              : leftSubmitted
                                ? "predao (izašao)"
                                : isSubmitted
                                  ? "predao"
                                  : leftWhileActive
                                    ? "napustio"
                                    : "u toku"}
                          </span>
                        ) : (
                          <span className="text-xs text-muted">nije ušao</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center text-xs tabular-nums text-muted">
                        {attempt
                          ? `${attempt.answered}/${session.questionCount}`
                          : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-center text-sm font-semibold tabular-nums">
                        {attempt ? (
                          <>
                            {attempt.score}
                            <span className="text-xs font-normal text-muted">
                              /{session.maxPoints}
                            </span>
                          </>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td className="px-2 py-2.5">
                        <div className="flex items-center justify-end gap-1">
                          {student.deviceBound ? (
                            <button
                              type="button"
                              onClick={() => releaseDevice(student)}
                              disabled={pending || pendingRelease === student.id}
                              className="btn btn-ghost !min-h-7 !p-1 text-muted hover:text-forest"
                              aria-label={`Oslobodi uređaj — ${student.name}`}
                              title={`Oslobodi uređaj — ${student.name}${
                                student.deviceIp
                                  ? ` (IP ${student.deviceIp})`
                                  : ""
                              }`}
                            >
                              {pendingRelease === student.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Link2Off className="h-3.5 w-3.5" />
                              )}
                            </button>
                          ) : null}
                          {attempt ? (
                            <button
                              type="button"
                              onClick={() => resetAttempt(attempt.id, student.name)}
                              disabled={pending || pendingReset === attempt.id}
                              className="btn btn-ghost !min-h-7 !p-1 text-muted hover:text-pencil"
                              aria-label={`Poništi pokušaj — ${student.name}`}
                              title="Poništi pokušaj"
                            >
                              {pendingReset === attempt.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <RotateCcw className="h-3.5 w-3.5" />
                              )}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => enterManualScore(student)}
                              disabled={pending || pendingManual === student.id}
                              className="btn btn-ghost !min-h-7 !p-1 text-muted hover:text-forest"
                              aria-label={`Ručno upiši rezultat — ${student.name}`}
                              title="Ručno upiši rezultat"
                            >
                              {pendingManual === student.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <PencilLine className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="mt-4 bg-paper-deep px-4 py-3">
            <div className="h-0.5 bg-rule">
              <div
                className="h-0.5 bg-forest transition-all duration-300 ease-in-out"
                style={{
                  width: `${
                    session.totalStudents > 0
                      ? Math.round((submitted.length / session.totalStudents) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            <p className="mt-2 text-[0.72rem] text-muted">
              Predalo {submitted.length} od {session.totalStudents} učenika.
              Rezultati se osvježavaju svake dvije sekunde.
            </p>
            <p className="mt-1 text-[0.72rem] text-muted">
              Ime je trajno vezano za telefon u ovom odjeljenju. Ikona pored
              učenika oslobađa uređaj ako je promijenio telefon ili izabrao
              pogrešno ime.
            </p>
          </div>
        </section>
      </div>

      {manualStudent ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setManualStudent(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="manual-score-title"
            className="surface w-full max-w-sm p-5"
          >
            <p id="manual-score-title" className="text-base font-semibold">
              Ručni upis rezultata
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Bodovi za {manualStudent.name} (0–{session.maxPoints}).
            </p>
            <label htmlFor="manual-score" className="label">
              Bodovi
            </label>
            <input
              id="manual-score"
              type="text"
              inputMode="numeric"
              autoFocus
              value={manualValue}
              onChange={(event) => {
                setManualValue(event.target.value);
                setManualError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  confirmManualScore();
                }
              }}
              className="input"
              aria-invalid={manualError ? true : undefined}
              aria-describedby={manualError ? "manual-score-error" : undefined}
            />
            {manualError ? (
              <p id="manual-score-error" role="alert" className="mt-2 text-xs text-pencil">
                {manualError}
              </p>
            ) : null}
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setManualStudent(null)}
                className="btn btn-secondary"
              >
                Odustani
              </button>
              <button
                type="button"
                onClick={confirmManualScore}
                className="btn btn-primary"
              >
                Sačuvaj
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
