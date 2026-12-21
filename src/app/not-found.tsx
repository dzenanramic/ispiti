import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col items-center justify-center px-4 py-16 text-center">
      <p className="text-sm font-semibold tracking-wide text-pencil uppercase">
        404
      </p>
      <h1 className="mt-2 text-3xl font-semibold text-ink">
        Stranica nije pronađena
      </h1>
      <p className="mt-3 text-ink-soft">
        Adresa koju si otvorio ne postoji ili je premještena.
      </p>
      <Link href="/" className="btn btn-primary mt-6">
        Nazad na početnu stranicu
      </Link>
    </main>
  );
}
