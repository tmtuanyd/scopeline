/** Lanes without data: the page keeps its shape while the numbers load. */
export default function Loading() {
  return (
    <div role="status" className="rounded-xl bg-surface p-5 ring-1 ring-line">
      <span className="sr-only">Loading</span>
      <div className="grid gap-4 motion-safe:animate-pulse" aria-hidden="true">
        {[70, 55, 82, 40, 63].map((width) => (
          <div key={width} className="h-3.5 rounded-r-[3px] bg-sunken" style={{ width: `${width}%` }} />
        ))}
      </div>
    </div>
  );
}
