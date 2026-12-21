"use client"; // Error boundaries must be Client Components

import { useEffect } from "react";

export default function Error({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest =
    error instanceof Error &&
    "digest" in error &&
    typeof error.digest === "string"
      ? error.digest
      : undefined;

  return (
    <main className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col items-center justify-center px-4 py-16 text-center">
      <p className="text-sm font-semibold tracking-wide text-pencil uppercase">
        Greška
      </p>
      <h1 className="mt-2 text-3xl font-semibold text-ink">
        Nešto nije u redu
      </h1>
      <p className="mt-3 text-ink-soft">
        Došlo je do neočekivane greške. Pokušaj ponovo — ako problem potraje,
        javi nastavniku ili administratoru.
      </p>
      {digest ? (
        <p className="mt-2 text-xs text-muted">Kod greške: {digest}</p>
      ) : null}
      <button type="button" onClick={() => retry()} className="btn btn-primary mt-6">
        Pokušaj ponovo
      </button>
    </main>
  );
}
