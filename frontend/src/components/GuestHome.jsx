import { useEffect } from "react";
import { LANGUAGES } from "./languages";
import { MOODS } from "./moods";
import { countVisit } from "../usage";

/** What visitors see before signing up: pick a language, tap a mood, hear music. */
export default function GuestHome({ languages, onLanguages, onMood, loadingMood, onSignIn, children }) {
  useEffect(() => countVisit("guest"), []);
  const toggle = (name) => onLanguages(languages.includes(name) ? languages.filter((l) => l !== name) : [...languages, name].slice(-3));

  return (
    <div className="min-h-screen bg-zinc-950 bg-[radial-gradient(120%_60%_at_50%_0%,rgba(212,175,55,0.10),transparent_70%)] text-white">
      <header className="max-w-3xl mx-auto flex items-center justify-between px-4 pt-5">
        <span className="font-serif italic text-2xl">Echomood</span>
        <button type="button" onClick={() => onSignIn("login")} className="btn-secondary px-4 py-2">Log in</button>
      </header>
      <main className="max-w-3xl mx-auto px-4 pt-8 pb-72 space-y-8">
        {children}
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold">How do you feel?</h1>
          <p className="mt-2 text-zinc-400">Tap a mood and listen. No account needed.</p>
        </div>
        <section aria-label="Moods" className="grid grid-cols-3 gap-2 sm:gap-3">
          {MOODS.map(({ id, label, emoji }) => (
            <button key={id} type="button" disabled={!!loadingMood} onClick={() => onMood(id)}
              className="card py-4 sm:py-5 flex flex-col items-center gap-1 text-sm font-medium hover:bg-surface-2 transition-colors disabled:cursor-wait">
              <span className="text-2xl" aria-hidden>{emoji}</span>
              {loadingMood === id ? "Starting…" : label}
            </button>
          ))}
        </section>
        <section aria-label="Languages">
          <h2 className="font-semibold mb-3">Songs in <span className="text-sm font-normal text-zinc-400">(up to three)</span></h2>
          <div className="flex gap-2 overflow-x-auto hide-scrollbar sm:flex-wrap pb-1">
            {LANGUAGES.map((name) => (
              <button key={name} type="button" aria-pressed={languages.includes(name)} onClick={() => toggle(name)}
                className={`chip shrink-0 ${languages.includes(name) ? "chip-active" : ""}`}>{name}</button>
            ))}
          </div>
        </section>
        <section className="card-pad flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-zinc-300 max-w-sm">A free account learns what you like, saves songs and playlists, and keeps a private mood journal.</p>
          <button type="button" onClick={() => onSignIn("register")} className="btn-primary px-5 py-2.5">Create free account</button>
        </section>
        <Legal />
      </main>
    </div>
  );
}

export function Legal() {
  return (
    <p className="text-xs text-zinc-400 text-center">
      <a className="underline" href="/privacy.html">Privacy</a> · <a className="underline" href="/terms.html">Terms</a> · Songs play through YouTube
    </p>
  );
}
