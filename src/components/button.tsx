import Link from "next/link";
import type { ComponentProps } from "react";

const BASE =
  "inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-[background-color,color,scale] duration-100 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 aria-busy:pointer-events-none aria-busy:opacity-70";
const VARIANTS = {
  primary: "bg-ink text-on-ink hover:bg-ink-hover",
  secondary: "bg-surface text-ink ring-1 ring-inset ring-line hover:bg-hover hover:ring-line-strong",
  quiet: "text-ink-2 hover:bg-hover hover:text-ink",
  danger: "text-over-text hover:bg-over-soft",
} as const;
const SIZES = { sm: "h-7 px-2.5 text-sm", md: "h-9 px-3.5 text-base", lg: "h-11 px-5 text-lg" } as const;

type Look = { variant?: keyof typeof VARIANTS; size?: keyof typeof SIZES };

const classes = ({ variant = "secondary", size = "md" }: Look, extra = "") => `${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${extra}`;

export function Button({ variant, size, className, type = "button", ...props }: Look & ComponentProps<"button">) {
  return <button type={type} className={classes({ variant, size }, className)} {...props} />;
}

export function ButtonLink({ variant, size, className, ...props }: Look & ComponentProps<typeof Link>) {
  return <Link className={classes({ variant, size }, className)} {...props} />;
}
