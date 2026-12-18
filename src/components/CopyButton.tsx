"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { clsx } from "clsx";

export function CopyButton({
  value,
  label = "Kopiraj link",
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  const stateClass = (visible: boolean) =>
    clsx(
      "[grid-area:1/1] transition-[opacity,transform,filter] duration-150 ease-out",
      visible
        ? "scale-100 opacity-100 blur-0"
        : "scale-90 opacity-0 blur-[2px]",
    );

  return (
    <button
      type="button"
      onClick={copy}
      className={clsx(className, "transition-transform duration-100 active:scale-[0.97]")}
      aria-label={copied ? "Kopirano" : label}
    >
      <span className="sr-only" aria-live="polite">
        {copied ? "Kopirano" : ""}
      </span>
      <span className={clsx("inline-grid", copied && "pulse-once")} aria-hidden="true">
        <Copy className={stateClass(!copied) + " h-4 w-4"} />
        <Check className={stateClass(copied) + " h-4 w-4 text-forest"} />
      </span>
      <span className="inline-grid text-left" aria-hidden="true">
        <span className={stateClass(!copied)}>{label}</span>
        <span className={stateClass(copied)}>Kopirano</span>
      </span>
    </button>
  );
}
