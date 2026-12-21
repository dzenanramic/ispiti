"use client";

import { useActionState, useState } from "react";
import { AlertCircle, CheckCircle2, Eye, EyeOff } from "lucide-react";
import { createTeacherAction, type CreateTeacherState } from "@/app/actions/admin";
import { SubmitButton } from "@/components/SubmitButton";

export function CreateTeacherForm() {
  const [state, formAction] = useActionState<CreateTeacherState, FormData>(
    createTeacherAction,
    {},
  );
  const [showPassword, setShowPassword] = useState(false);

  return (
    <form action={formAction} className="space-y-3">
      {state.error ? (
        <div role="alert" className="flex items-start gap-2 rounded-sm bg-pencil-wash px-3 py-2 text-xs text-pencil">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {state.error}
        </div>
      ) : null}
      {state.success ? (
        <div role="status" className="flex items-start gap-2 pulse-once rounded-sm bg-forest-wash px-3 py-2 text-xs text-forest-deep">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {state.success}
        </div>
      ) : null}

      <div>
        <label htmlFor="teacher-name" className="label">
          Ime i prezime
        </label>
        <input
          id="teacher-name"
          name="name"
          required
          className="input"
          placeholder="npr. Amina Karić"
        />
      </div>
      <div>
        <label htmlFor="teacher-email" className="label">
          Email
        </label>
        <input
          id="teacher-email"
          name="email"
          type="email"
          required
          className="input"
          placeholder="ime@skola.ba"
        />
      </div>
      <div>
        <label htmlFor="teacher-password" className="label">
          Početna lozinka
        </label>
        <div className="relative">
          <input
            id="teacher-password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            required
            minLength={8}
            className="input pr-11"
            placeholder="najmanje 8 znakova"
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Sakrij lozinku" : "Prikaži lozinku"}
            className="absolute right-1 top-1/2 -translate-y-1/2 p-2 text-muted transition-colors ease-out hover:text-ink"
          >
            {showPassword ? (
              <EyeOff className="h-4 w-4" />
            ) : (
              <Eye className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      <SubmitButton className="w-full" pendingLabel="Dodajem…">
        Dodaj nastavnika
      </SubmitButton>
    </form>
  );
}
