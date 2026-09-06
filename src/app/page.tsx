export default function Home() {
  return (
    <main className="min-h-screen bg-[#0b0c0e] px-5 py-6 text-[#f4f5f6] sm:px-10 sm:py-10">
      <div className="mx-auto flex min-h-[calc(100vh-3rem)] max-w-5xl flex-col justify-between border border-white/10 bg-[#101215] p-5 sm:min-h-[calc(100vh-5rem)] sm:p-10">
        <header className="flex items-center justify-between border-b border-white/10 pb-5 font-mono text-[11px] uppercase tracking-[0.18em] text-white/55">
          <span>Countersign</span>
          <span>Base mainnet / 8453</span>
        </header>
        <section className="max-w-3xl py-20 sm:py-28">
          <p className="mb-6 font-mono text-xs uppercase tracking-[0.2em] text-[#b4f36b]">Preflight safety gate</p>
          <h1 className="max-w-2xl text-4xl font-medium leading-[1.05] tracking-[-0.04em] sm:text-7xl">
            Seven live checks before you sign.
          </h1>
          <p className="mt-7 max-w-xl text-base leading-7 text-white/60 sm:text-lg">
            Verify the exact Coinbase token, oracle state, executable price, and pool depth before a Base stock swap.
          </p>
        </section>
        <footer className="flex flex-col gap-2 border-t border-white/10 pt-5 font-mono text-[11px] uppercase tracking-[0.15em] text-white/40 sm:flex-row sm:justify-between">
          <span>Registry / policy / pause / multiplier / oracle / price / depth</span>
          <span>Read before signing</span>
        </footer>
      </div>
    </main>
  );
}
