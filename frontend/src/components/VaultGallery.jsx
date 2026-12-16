import { useEffect, useState } from "react";
import axios from "axios";

export default function VaultGallery({ username, onPlayTrack }) {
  const [tracks, setTracks] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeExternalUrl, setActiveExternalUrl] = useState("");

  useEffect(() => {
    if (!username) {
      setTimeout(() => {
        setTracks([]);
        setIsLoading(false);
      }, 0);
      return;
    }
    const fetchTracks = async () => {
      try {
        setIsLoading(true);
        setError("");
        const res = await axios.get("http://localhost:5000/api/vault/tracks", {
          params: { username },
        });
        const fetched = res.data?.tracks ?? [];
        setTracks(Array.isArray(fetched) ? fetched : []);
      } catch {
        setError("Unable to load your vault tracks right now.");
      } finally {
        setIsLoading(false);
      }
    };
    fetchTracks();

    window.addEventListener('vaultUpdate', fetchTracks);
    return () => {
      window.removeEventListener('vaultUpdate', fetchTracks);
    };
  }, [username]);

  // Local (non-YouTube) tracks only go into the audio queue
  const localTracks = tracks.filter((t) => !t.is_external);

  const handleLocalPlay = (track) => {
    // Pass (clickedTrack, fullLocalTrackList) to match the universal handlePlay signature
    onPlayTrack?.(track, localTracks);
  };

  const toggleExternalPlayer = (url) => {
    setActiveExternalUrl((prev) => (prev === url ? "" : url));
  };

  return (
    <div className="w-full">
      <div className="mb-6">
        <p className="eyebrow mb-1">
          Only visible to you
        </p>
        <h3 className="section-title">Your uploads</h3>
      </div>

      {/* Loading */}
      {isLoading && (
        <div className="card p-8 text-center">
          <p className="text-sm text-zinc-300">Loading your vault…</p>
        </div>
      )}

      {/* Error */}
      {!isLoading && error && (
        <div className="p-8 text-center border rounded-2xl border-red-400/30 bg-red-500/10">
          <p className="text-sm text-red-200">{error}</p>
        </div>
      )}

      {/* Empty */}
      {!isLoading && !error && tracks.length === 0 && (
        <div className="card p-10 text-center">
          <p className="text-sm text-zinc-300">Your vault is empty.</p>
          <p className="text-xs text-zinc-500 mt-2">
            Upload an MP3 above, or save tracks from the AI DJ recommendations using the ♡ button.
          </p>
        </div>
      )}

      {/* Track grid */}
      {!isLoading && !error && tracks.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {tracks.map((track, index) => (
            <div
              key={`${track.file_url}-${index}`}
              className="card relative flex flex-col p-4 transition-colors group hover:bg-surface-2"
            >
              {/* Track info */}
              <div className="pb-3">
                <h4 className="text-base font-semibold text-white truncate">
                  {track.track_name}
                </h4>
                <p className="text-sm text-zinc-400 truncate mt-0.5">
                  {track.artist_name}
                </p>
                {track.is_external && (
                  <p className="meta mt-1">
                    YouTube
                  </p>
                )}
              </div>

              {/* Mood tags */}
              {(track.mood_tags ?? []).length > 0 && (
                <div className="flex flex-wrap gap-2 mb-4">
                  {track.mood_tags.map((tag) => (
                    <span
                      key={`${track.file_url}-${tag}`}
                      className="tag"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {/* Playback */}
              {track.is_external ? (
                <>
                  <button
                    onClick={() => toggleExternalPlayer(track.file_url)}
                    className="btn-secondary w-full mt-auto py-2 text-xs"
                  >
                    {activeExternalUrl === track.file_url
                      ? "Hide Player"
                      : "Play on YouTube"}
                  </button>
                  {activeExternalUrl === track.file_url && (
                    <div className="mt-3 overflow-hidden rounded-xl border border-white/10 bg-black/30 aspect-video">
                      <iframe
                        src={track.file_url}
                        title={`${track.track_name}-player`}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                        className="w-full h-full border-0"
                      />
                    </div>
                  )}
                </>
              ) : (
                <button
                  onClick={() => handleLocalPlay(track)}
                  className="btn-secondary w-full mt-auto py-2 text-xs"
                >
                  Play
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}