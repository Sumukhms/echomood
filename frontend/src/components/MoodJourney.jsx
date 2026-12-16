import { useState } from "react";
import axios from "axios";
import { MOODS } from "./moods";
import { LANGUAGES } from "./languages";

const label = id => MOODS.find(mood => mood.id === id)?.label || id;

export default function MoodJourney({ currentTrack, onPlayTrack }) {
  const [start, setStart] = useState("sad");
  const [end, setEnd] = useState("happy");
  const [language, setLanguage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function play(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { data } = await axios.post("http://localhost:5000/api/mood/journey", { start, end, language });
      const tracks = data.tracks.map(track => ({ ...track, journeyPath: data.stages }));
      onPlayTrack(tracks[0], tracks, { journey: true });
    } catch (err) {
      setError(err.response?.data?.message || "Couldn’t build your journey. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-white/10 bg-gradient-to-r from-indigo-950/60 via-zinc-900 to-amber-950/30 p-5">
      <h2 className="section-title">Mood Journey</h2>
      <p className="mt-1 mb-4 text-sm text-zinc-400">Pick how you feel and where you want the music to take you.</p>
      <form onSubmit={play} className="grid grid-cols-2 gap-3 md:grid-cols-4 items-end">
        {[[start, setStart, "I feel"], [end, setEnd, "Take me to"]].map(([value, change, title]) => (
          <label key={title} className="text-sm text-zinc-300">{title}
            <select disabled={busy} className="input mt-1 w-full bg-zinc-900" value={value} onChange={e => change(e.target.value)}>
              {MOODS.map(mood => <option key={mood.id} value={mood.id}>{mood.emoji} {mood.label}</option>)}
            </select>
          </label>
        ))}
        <label className="text-sm text-zinc-300">Language
          <select disabled={busy} className="input mt-1 w-full bg-zinc-900" value={language} onChange={e => setLanguage(e.target.value)}>
            <option value="">All languages</option>
            {LANGUAGES.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>
        <button className="btn-primary justify-center py-3" disabled={busy || start === end}>
          {busy ? "Building…" : "Play journey"}
        </button>
      </form>
      {start === end && <p className="mt-3 text-sm">Choose two different moods.</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
      {currentTrack?.journeyPath && (
        <div className="mt-4 flex flex-wrap gap-2 items-center text-sm" aria-live="polite">
          {currentTrack.journeyPath.map((stage, index) => (
            <span key={stage} className={stage === currentTrack.journey_stage ? "text-gold-400 font-bold" : "text-zinc-400"}>
              {index > 0 && "→ "}{label(stage)}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
