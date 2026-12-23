import { useEffect, useState } from "react";
import axios from "axios";

/** The mix behind a /m/<id> link: the exact songs that were shared. */
export default function SharedMix({ id, onPlay, onClose }) {
  const [mix, setMix] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    axios.get(`http://localhost:5000/api/share/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then((res) => { setMix(res.data); setError(""); })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err.response?.status === 404 ? "This mix has expired or was removed." : "Couldn't open this mix. The server may be waking up.");
      });
    return () => controller.abort();
  }, [id, attempt]);

  return (
    <section aria-label="Shared mix" className="card-pad animate-fade-in">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow mb-1">Shared with you</p>
          <h2 className="text-2xl font-bold text-white break-words">{mix?.name || (error ? "Shared mix" : "Opening the mix…")}</h2>
          {mix && <p className="meta mt-1">{mix.tracks.length} {mix.tracks.length === 1 ? "song" : "songs"}</p>}
        </div>
        <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white p-1" aria-label="Close shared mix">✕</button>
      </div>
      {error && <div role="alert" className="mt-4 text-sm text-zinc-300">{error}
        {!error.includes("expired") && <button className="btn-secondary ml-3 px-3 py-1.5 text-xs" onClick={() => setAttempt((n) => n + 1)}>Try again</button>}</div>}
      {mix && <>
        <button type="button" className="btn-primary px-6 py-2.5 mt-4" onClick={() => onPlay(mix.tracks[0], mix.tracks)}>▶ Play</button>
        <ul className="mt-4 max-h-72 overflow-y-auto custom-scrollbar">
          {mix.tracks.map((track) => (
            <li key={track.video_id}>
              <button type="button" onClick={() => onPlay(track, mix.tracks)} className="w-full flex items-center gap-3 p-2 rounded-lg text-left hover:bg-white/5">
                <img src={track.cover_url} alt="" loading="lazy" className="w-10 h-10 rounded object-cover bg-zinc-800" />
                <span className="min-w-0"><span className="block text-sm text-white truncate">{track.track_name}</span>
                  <span className="block text-xs text-zinc-400 truncate">{track.artist_name}</span></span>
              </button>
            </li>
          ))}
        </ul>
      </>}
    </section>
  );
}
