import Link from "next/link";
import { Logo } from "@/components/logo";
import { EnterDemo } from "@/features/landing/enter-demo";
import { ScopeGame } from "@/features/landing/scope-game";
import { getSessionUser } from "@/server/session";

export default async function LandingPage() {
  const user = await getSessionUser();
  return (
    <>
      <div className="bg-mark text-[#0f2a2e]">
        <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-8">
          <Logo className="text-xl" />
          <Link href={user ? "/start" : "/sign-in"} className="font-medium underline decoration-[#0f2a2e]/40 underline-offset-4 hover:decoration-[#0f2a2e]">
            {user ? "Open your workspace" : "Sign in"}
          </Link>
        </header>
        <div className="mx-auto grid max-w-6xl gap-x-16 gap-y-8 px-4 pt-8 pb-44 sm:px-8 sm:pt-14 lg:grid-cols-[1.25fr_1fr]">
          <div>
            <h1 className="text-[clamp(2.6rem,7vw,4.75rem)] leading-[0.98] font-bold tracking-[-0.035em]" style={{ fontStretch: "112%" }}>
              Know what was agreed. Charge for the rest.
            </h1>
            <p className="mt-6 max-w-[46ch] text-lg leading-relaxed">
              Scopeline is project management for small agencies. Every task and hour belongs to something your client agreed to pay for, so you see work heading past that line in time to turn it into a change order.
            </p>
          </div>
          <section aria-labelledby="demo" className="self-end">
            <h2 id="demo" className="mb-3 text-lg">Open the demo, no sign-up</h2>
            <EnterDemo />
          </section>
        </div>
      </div>
      <main className="mx-auto max-w-6xl px-4 sm:px-8">
        <section aria-label="Try it" className="-mt-36">
          <ScopeGame />
        </section>
        <section className="grid gap-x-16 gap-y-10 py-20 md:grid-cols-3">
          <Point title="The line">Each scope item has a price and an hour budget. The forecast compares hours used with work done, and says how it got there.</Point>
          <Point title="The request">A client asks for something new. It is either covered by an item, and becomes a task on it, or it is priced as a change order.</Point>
          <Point title="The approval">Your client approves in their portal. Scope, price and budget move together, and the approved version can never be edited.</Point>
        </section>
      </main>
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-x-8 gap-y-2 px-4 py-6 text-sm text-ink-2 sm:px-8">
          <p className="max-w-[70ch]">A personal project by Tuan Tran. Fernhill Studio and its clients are invented, and demo billing never charges anyone. Demo workspaces are private to you and deleted within a day.</p>
          <nav aria-label="More" className="flex gap-5">
            <Link href="/docs/api" className="underline underline-offset-4">API reference</Link>
            <Link href="/sign-up" className="underline underline-offset-4">Create an account</Link>
          </nav>
        </div>
      </footer>
    </>
  );
}

function Point({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <h2 className="text-xl">{title}</h2>
      <p className="mt-2 text-lg leading-relaxed text-ink-2">{children}</p>
    </div>
  );
}
