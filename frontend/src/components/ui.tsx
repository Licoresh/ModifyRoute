import React, { useEffect } from "react";
import { X } from "lucide-react";

export function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-xl border border-[var(--mr-border)] bg-[var(--mr-surface)] ${className}`}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  breadcrumb,
  title,
  subtitle,
  action,
}: {
  breadcrumb: string;
  title: string;
  subtitle: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <div className="mb-1 text-xs font-medium text-[var(--mr-ink-muted)]">{breadcrumb}</div>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--mr-ink)] sm:text-3xl">
          {title}
        </h1>
        <p className="mt-1 text-sm text-[var(--mr-ink-muted)]">{subtitle}</p>
      </div>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
}) {
  const base =
    "inline-flex items-center justify-center gap-1.5 font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";
  const sizes =
    size === "sm" ? "px-3 py-1.5 text-xs rounded-lg" : "px-4 py-2 text-sm rounded-full";
  const variants = {
    primary:
      "bg-[var(--mr-accent)] text-[var(--mr-accent-fg)] hover:bg-[var(--mr-accent-hover)] border border-transparent",
    secondary:
      "bg-[var(--mr-surface)] text-[var(--mr-ink)] border border-[var(--mr-border-strong)] hover:bg-[var(--mr-surface-subtle)]",
    ghost:
      "bg-transparent text-[var(--mr-ink-muted)] hover:text-[var(--mr-ink)] hover:bg-[var(--mr-surface-subtle)] rounded-lg",
    danger:
      "bg-[var(--mr-danger-bg)] text-[var(--mr-danger)] border border-[var(--mr-danger)]/25 hover:opacity-90",
  };
  return (
    <button className={`${base} ${sizes} ${variants[variant]} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function Badge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: "neutral" | "success" | "warning" | "danger" | "info" | "accent";
  children: React.ReactNode;
  className?: string;
}) {
  const tones = {
    neutral: "bg-[var(--mr-surface-muted)] text-[var(--mr-ink-muted)]",
    success: "bg-[var(--mr-success-bg)] text-[var(--mr-success)]",
    warning: "bg-[var(--mr-warning-bg)] text-[var(--mr-warning)]",
    danger: "bg-[var(--mr-danger-bg)] text-[var(--mr-danger)]",
    info: "bg-[var(--mr-info-bg)] text-[var(--mr-info)]",
    accent: "bg-[var(--mr-accent-subtle)] text-[var(--mr-accent-ink)]",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
        checked ? "bg-[var(--mr-accent)]" : "bg-[var(--mr-surface-muted)] border border-[var(--mr-border-strong)]"
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
          checked
            ? "translate-x-4.5 bg-[var(--mr-accent-fg)]"
            : "translate-x-0.5 bg-[var(--mr-ink-muted)]"
        }`}
      />
    </button>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <Card className="p-8 sm:p-10">
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--mr-border)] bg-[var(--mr-bg)]/45 px-6 py-10 text-center">
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--mr-border)] bg-[var(--mr-surface)] text-[var(--mr-ink)]">
          {icon}
        </div>
        <h3 className="text-lg font-semibold text-[var(--mr-ink)]">{title}</h3>
        <p className="mt-1.5 max-w-md text-sm text-[var(--mr-ink-muted)]">{description}</p>
        {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
      </div>
    </Card>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[var(--mr-border-strong)] bg-[var(--mr-surface)] p-6">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-[var(--mr-ink)]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-[var(--mr-ink-muted)]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-[var(--mr-ink-muted)] hover:bg-[var(--mr-surface-subtle)] hover:text-[var(--mr-ink)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const inputClass =
  "w-full rounded-lg border border-[var(--mr-border-strong)] bg-[var(--mr-surface)] px-3 py-2 text-sm text-[var(--mr-ink)] placeholder:text-[var(--mr-ink-muted)]/70 focus:border-[var(--mr-accent-ink)] focus:outline-none";
