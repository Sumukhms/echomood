import { useState } from "react";
import SearchBar from "./SearchBar";
import TrackRow from "./TrackRow";
import useFavorites from "../hooks/useFavorites";
import { MOODS, getVibeGradient } from "./moods";
import { t } from "../i18n";

export default function SearchPage({ username, onPlayTrack, onStartMoodRadio, radioLoadingMood, currentTrack }) {
  const [results, setResults] = useState([]);
  const [query, setQuery] = useState("");
  const [failed, setFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const { isLiked, toggleLike } = useFavorites(username);

  const currentKey = currentTrack?.file_url || currentTrack?.preview_url;

  return (
    <div className="w-full max-w-6xl mx-auto pb-10 animate-fade-in">
      <h1 className="page-title mb-5">{t("Search")}</h1>
      <div className="mb-8">
        <SearchBar
          onSearchResults={(r, q, err) => { setResults(r); setQuery(q); setFailed(!!err); }}
          onClear={() => { setResults([]); setQuery(""); setFailed(false); }}
          retryKey={retryKey}
        />
      </div>

      {query === "" ? (
        <section>
          <h2 className="section-title mb-4">Browse by mood</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {MOODS.map(({ id, label, emoji }) => (
              <button
                key={id}
                onClick={() => onStartMoodRadio?.(id)}
                disabled={!!radioLoadingMood}
                className="relative h-24 sm:h-28 rounded-xl overflow-hidden text-left p-4 hover:scale-[1.02] transition-transform disabled:cursor-wait"
                style={{ background: getVibeGradient(id) }}
              >
                <span className="text-lg sm:text-xl font-bold text-white drop-shadow">
                  {radioLoadingMood === id ? t("Starting…") : t(label)}
                </span>
                <span className="absolute -bottom-1 -right-1 text-5xl rotate-12 opacity-80">{emoji}</span>
              </button>
            ))}
          </div>
          <p className="text-xs text-zinc-400 mt-3">Tap a mood to start an endless radio.</p>
        </section>
      ) : failed ? (
        <div className="py-16 text-center">
          <h3 className="section-title mb-2">Search isn't working right now</h3>
          <p className="text-zinc-400 text-sm mb-5">Check your connection, or the server may be waking up.</p>
          <button onClick={() => setRetryKey((k) => k + 1)} className="btn-secondary">Try again</button>
        </div>
      ) : results.length === 0 ? (
        <div className="py-16 text-center">
          <h3 className="section-title mb-2">No results for "{query}"</h3>
          <p className="text-zinc-400 text-sm">Check the spelling, or try an artist, song or language.</p>
        </div>
      ) : (
        <section>
          <div className="flex items-end justify-between mb-3">
            <h2 className="section-title">Songs</h2>
            <button onClick={() => onPlayTrack(results[0], results)} className="text-sm text-zinc-400 hover:text-white font-semibold">
              Play all
            </button>
          </div>
          <div className="flex flex-col">
            {results.map((track, idx) => (
              <TrackRow
                key={`${track.track_name}-${track.artist_name}-${idx}`}
                track={track}
                index={idx}
                username={username}
                isActive={!!currentKey && (track.file_url || track.preview_url) === currentKey}
                isLiked={isLiked(track)}
                onToggleLike={toggleLike}
                onPlay={() => onPlayTrack(track, results)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
