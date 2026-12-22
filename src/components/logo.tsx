/** Three lanes and the agreed line: the chart the product is built around. */
export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold wide tracking-tight ${className}`}>
      <svg viewBox="0 0 20 20" className="size-5" aria-hidden="true">
        <path fill="currentColor" d="M1 3.5h9.5V7H1zM1 8.5h13.5V12H1zM1 13.5h7V17H1z" />
        <path fill="var(--over)" d="M16 8.5h3V12h-3z" />
        <path fill="var(--mark)" stroke="currentColor" strokeWidth=".6" d="M14 .8h1.9v18.4H14z" />
      </svg>
      Scopeline
    </span>
  );
}
