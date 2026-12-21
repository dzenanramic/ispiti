"use client"; // Error boundaries must be Client Components

export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  // global-error must include html and body tags. Global CSS is not loaded
  // here (the root layout is replaced), so styles are inline.
  return (
    <html lang="bs">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#f7f7f3",
          color: "#171a17",
          fontFamily: "system-ui, sans-serif",
          textAlign: "center",
          padding: "1rem",
        }}
      >
        <main>
          <h1 style={{ fontSize: "1.75rem", margin: "0 0 0.75rem" }}>
            Nešto nije u redu
          </h1>
          <p style={{ color: "#4b554d", margin: "0 0 1.5rem" }}>
            Došlo je do neočekivane greške. Pokušaj ponovo — ako problem
            potraje, javi administratoru.
          </p>
          {error instanceof Error && error.message ? (
            <p
              style={{
                color: "#b23a2a",
                fontSize: "0.85rem",
                margin: "0 0 1.5rem",
              }}
            >
              {error.message}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => retry()}
            style={{
              backgroundColor: "#17533d",
              color: "#ffffff",
              border: "1px solid #17533d",
              borderRadius: "0.375rem",
              padding: "0.5rem 0.95rem",
              fontSize: "0.875rem",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Pokušaj ponovo
          </button>
        </main>
      </body>
    </html>
  );
}
