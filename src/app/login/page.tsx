import { redirect } from "next/navigation";
import { Brand } from "@/components/Brand";
import { getSession } from "@/lib/auth";
import { currentSchoolYear } from "@/lib/format";
import { LoginForm } from "./LoginForm";

export const metadata = {
  title: "Prijava",
};

export default async function LoginPage() {
  const user = await getSession();
  if (user) redirect("/teacher");

  return (
    <div className="flex min-h-screen flex-col lg:grid lg:grid-cols-[minmax(0,1.25fr)_minmax(22rem,1fr)]">
      <section className="page-enter flex flex-col justify-between px-6 py-6 lg:px-14 lg:py-10">
        <Brand href="/login" />

        <div className="mx-auto w-full max-w-[34rem] py-14">
          <h1 className="text-[2.6rem] sm:text-[3.4rem]">
            Pet minuta na početku časa,
            <br />
            cijelo odjeljenje na istoj stranici
          </h1>
          <p className="mt-6 max-w-[46ch] text-[1.0625rem] leading-[1.7] text-ink-soft">
            Nastavnik pripremi pet pitanja iz zadnje lekcije. Učenici ih riješe
            na telefonu, a bodovi se odmah sabiraju u pregledu uspjeha.
          </p>

          <div className="mt-10 flex max-w-[46ch] flex-wrap gap-x-8 gap-y-3 font-sans text-sm">
            <p>
              <span className="text-muted">Pitanja</span>
              <br />
              tačno/netačno, jedan odgovor, dopuna
            </p>
            <p>
              <span className="text-muted">Ulaz</span>
              <br />
              kod od šest znakova ili QR
            </p>
            <p>
              <span className="text-muted">Trajanje</span>
              <br />
              pet minuta, po tvojoj komandi
            </p>
          </div>
        </div>

        <p className="font-sans text-xs text-muted">
          Školska godina {currentSchoolYear()}
        </p>
      </section>

      <section className="flex flex-col justify-center order-first bg-paper-deep px-6 py-12 sm:px-10 lg:order-none">
        <div className="mx-auto w-full max-w-sm">
          <h2 className="text-[1.6rem]">Prijava</h2>
          <p className="mt-1 font-sans text-sm text-ink-soft">
            Školskim nalogom koji ti je dodijelio administrator.
          </p>

          <div className="mt-7">
            <LoginForm />
          </div>

          <p className="mt-10 font-sans text-xs leading-relaxed text-muted">
            Nemaš nalog? Obrati se administratoru škole — nalozi se ne otvaraju
            javno.
          </p>
        </div>
      </section>
    </div>
  );
}
