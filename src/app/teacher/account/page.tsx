import { PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/guard";
import { ChangePasswordForm } from "./ChangePasswordForm";

export const metadata = { title: "Nalog" };

export default async function AccountPage() {
  const user = await requireUser();

  return (
    <>
      <PageHeader
        title="Podešavanja naloga"
        description="Promijeni lozinku koju si dobio od administratora."
      />

      <div className="grid max-w-3xl gap-10 md:grid-cols-[1fr_1.2fr]">
        <section>
          <h2 className="section-title">Nalog</h2>
          <p className="mt-3 text-base font-medium">{user.name}</p>
          <p className="mt-0.5 text-xs text-muted">{user.email}</p>
          <p className="mt-4 text-xs leading-relaxed text-muted">
            {user.role === "admin" ? "Administrator" : "Nastavnik"} · pristup
            odjeljenjima i kvizovima vezanim za ovaj nalog.
          </p>
          <p className="mt-5 text-xs leading-relaxed text-muted">
            Ako si zaboravio lozinku, administrator je može resetovati bez
            pristupa tvom emailu.
          </p>
        </section>

        <section className="surface p-5">
          <h2 className="section-title">Promjena lozinke</h2>
          <p className="mb-4 mt-0.5 text-xs text-muted">
            Nakon promjene ostaješ prijavljen na ovom uređaju.
          </p>
          <ChangePasswordForm />
        </section>
      </div>
    </>
  );
}
