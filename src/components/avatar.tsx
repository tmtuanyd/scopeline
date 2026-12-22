const initials = (name: string) => name.split(/\s+/).flatMap((word) => word[0] ?? []).slice(0, 2).join("").toUpperCase();

export function Avatar({ name, size = "sm" }: { name: string; size?: "sm" | "md" }) {
  return (
    <span title={name} className={`inline-flex shrink-0 items-center justify-center rounded-full bg-logged-soft font-semibold text-good-text ${size === "md" ? "size-8 text-xs" : "size-6 text-[0.625rem]"}`}>
      <span aria-hidden="true">{initials(name)}</span>
      <span className="sr-only">{name}</span>
    </span>
  );
}
