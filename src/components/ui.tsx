import { clsx } from "clsx";
import { statusLabel } from "@/lib/format";

export function PageHeader({
  meta,
  title,
  description,
  actions,
}: {
  /** Kratka prava informacija (razred, godina, datum), ne dekoracija. */
  meta?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="page-enter mb-10">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-[2rem] sm:text-[2.5rem]">{title}</h1>
          {meta ? (
            <p className="mt-2 font-sans text-[0.8125rem] text-muted">{meta}</p>
          ) : null}
          {description ? (
            <p className="mt-3 max-w-[62ch] text-[0.9375rem] leading-relaxed text-ink-soft">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>
        ) : null}
      </div>
    </header>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={clsx(
        "badge",
        status === "active"
          ? "text-forest-deep"
          : status === "lobby"
            ? "text-ink-soft"
            : "text-muted",
      )}
    >
      <span
        className={clsx(
          "h-1.5 w-1.5 rounded-full",
          status === "active"
            ? "bg-forest"
            : status === "lobby"
              ? "bg-muted"
              : "bg-rule",
        )}
      />
      {statusLabel(status)}
    </span>
  );
}

/**
 * Red statistike u jednom pravcu — kao naslovna strana lekcije,
 * a ne četiri jednake kartice.
 */
export function StatRow({
  items,
}: {
  items: { label: string; value: string | number; hint?: string }[];
}) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-5 py-2 sm:grid-cols-4">
      {items.map((item) => (
        <div key={item.label}>
          <dt className="font-sans text-xs text-muted">{item.label}</dt>
          <dd className="mt-1.5 font-data text-[1.6rem] font-semibold leading-none">
            {item.value}
          </dd>
          {item.hint ? (
            <p className="mt-1.5 font-sans text-xs text-muted">{item.hint}</p>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

export function EmptyState({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="py-3">
      <p className="text-lg">{title}</p>
      {description ? (
        <p className="mt-1 max-w-[52ch] text-sm leading-relaxed text-ink-soft">
          {description}
        </p>
      ) : null}
      {children ? <div className="mt-4">{children}</div> : null}
    </div>
  );
}

export function Banner({
  tone = "info",
  children,
}: {
  tone?: "info" | "warning" | "danger";
  children: React.ReactNode;
}) {
  const styles = {
    info: "bg-forest-wash text-forest-deep",
    warning: "bg-ink-wash text-ink",
    danger: "bg-pencil-wash text-pencil",
  }[tone];

  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={clsx(
        "rounded-sm px-4 py-2.5 font-sans text-sm leading-relaxed",
        styles,
      )}
    >
      {children}
    </div>
  );
}
