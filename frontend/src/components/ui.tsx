import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { ComponentProps, ReactNode } from "react";

export function cn(...values: ClassValue[]) {
  return twMerge(clsx(values));
}

const buttonStyles = cva("inline-flex items-center justify-center gap-2 rounded-md text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest/30 disabled:pointer-events-none disabled:opacity-50", {
  variants: {
    variant: {
      primary: "bg-forest text-white hover:bg-[#124a39]",
      secondary: "border border-line bg-white text-ink hover:bg-[#f6f8f5]",
      ghost: "text-slate-600 hover:bg-slate-100 hover:text-ink",
      danger: "bg-rose-50 text-rose-700 hover:bg-rose-100",
      dark: "bg-[#26372f] text-white hover:bg-[#31463c]",
    },
    size: {
      default: "h-10 px-4",
      sm: "h-8 px-3 text-xs",
      icon: "size-9 p-0",
    },
  },
  defaultVariants: { variant: "primary", size: "default" },
});

type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonStyles>;

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return <button className={cn(buttonStyles({ variant, size }), className)} {...props} />;
}

export function Card({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("rounded-lg border border-line bg-white shadow-panel", className)} {...props} />;
}

export function CardHeading({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex items-center justify-between gap-4 border-b border-line px-5 py-4", className)} {...props} />;
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return <span aria-label={name} className={cn("grid size-10 shrink-0 place-items-center rounded-full bg-[#dbe9df] font-display text-sm font-bold text-forest", className)}>{initials || "?"}</span>;
}

export function Badge({ children, tone = "neutral", className }: { children: ReactNode; tone?: "neutral" | "green" | "amber" | "red" | "blue"; className?: string }) {
  const tones = {
    neutral: "bg-slate-100 text-slate-600",
    green: "bg-emerald-50 text-emerald-700",
    amber: "bg-amber-50 text-amber-700",
    red: "bg-rose-50 text-rose-700",
    blue: "bg-sky-50 text-sky-700",
  };
  return <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold", tones[tone], className)}>{children}</span>;
}

export function Field({ label, error, className, ...props }: ComponentProps<"input"> & { label: string; error?: string }) {
  return <label className={cn("grid gap-1.5", className)}>
    <span className="text-xs font-semibold text-slate-700">{label}</span>
    <input className="h-11 w-full rounded-md border border-line bg-white px-3 text-sm text-ink outline-none transition focus:border-forest focus:ring-2 focus:ring-forest/10" {...props} />
    {error && <span className="text-xs text-rose-700">{error}</span>}
  </label>;
}

export function PageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) {
  return <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
    <div>
      <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-forest">{eyebrow}</p>
      <h1 className="font-display text-[28px] font-bold leading-tight text-ink">{title}</h1>
      <p className="mt-1.5 max-w-2xl text-sm leading-6 text-slate-500">{description}</p>
    </div>
    {action}
  </div>;
}