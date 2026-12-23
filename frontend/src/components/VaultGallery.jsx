import { useEffect, useState } from "react";
import axios from "axios";
import { toast } from "../toast";

const inMb = (bytes) => Math.round(bytes / 1024 / 1024);

export default function VaultGallery({ username, onPlayTrack }) {
  const [tracks, setTracks] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [space, setSpace] = useState(null);
  const [deletingUrl, setDeletingUrl] = useState("");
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
        setSpace(res.data?.limit_bytes ? { used: res.data.used_bytes, limit: res.data.limit_bytes } : null);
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

  const deleteTrack = async (track) => {
    if (!window.confirm(`Delete “${track.track_name}”? This can't be undone.`)) return;
    setDeletingUrl(track.file_url);
    try {
      await axios.delete(`http://localhost:5000/api/vault/tracks/${encodeURIComponent(track.file_url.split("/").pop())}`);
      toast.success("Song deleted.");
      window.dispatchEvent(new Event("vaultUpdate"));
      window.dispatchEvent(new Event("libraryUpdate")); // it also leaves playlists and liked songs
    } catch (err) {
      toast.error(err.response?.data?.error || "Couldn't delete the song. Please try again.");
    } finally {
      setDeletingUrl("");
    }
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
        {space && <p className="meta mt-1">{inMb(space.used)} of {inMb(space.limit)} MB used</p>}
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
          <p className="text-xs text-zinc-400 mt-2">
            Upload an MP3 or WAV above. Only you can play your uploads.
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
                <div className="flex gap-2 mt-auto">
                  <button
                    onClick={() => handleLocalPlay(track)}
                    className="btn-secondary flex-1 py-2 text-xs"
                  >
                    Play
                  </button>
                  <button
                    onClick={() => deleteTrack(track)}
                    disabled={deletingUrl === track.file_url}
                    aria-label={`Delete ${track.track_name}`}
                    className="btn-ghost py-2 text-xs"
                  >
                    {deletingUrl === track.file_url ? "Deleting…" : "Delete"}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}