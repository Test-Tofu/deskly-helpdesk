// Placeholder shell. Deliberately not building signup/login pages yet —
// this round's scope was the database, auth API, admin login/API,
// security and tests (see docs/decisions.md). Theme tokens (deskly-*,
// tailwind.config.ts) are wired so the next round's pages just use them.
export default function App() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-white">
      <h1 className="text-3xl font-semibold text-deskly-700">Deskly</h1>
      <p className="text-slate-500">Frontend scaffold ready. Pages come next.</p>
    </div>
  );
}
