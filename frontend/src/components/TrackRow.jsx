import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { toast } from "../toast";

/**
 * One song in a list: click to play, heart to like, "+" to add to a playlist.
 * Used by Home (Discover, mixes), Search and mix views so every list behaves the same.
 */
export default function TrackRow({ track, index, onPlay, username, isLiked, onToggleLike, isActive }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [playlists, setPlaylists] = useState(null);
  const [addedTo, setAddedTo] = useState(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  const openMenu = async (e) => {
    e.stopPropagation();
    const next = !menuOpen;
    setMenuOpen(next);
    if (next && playlists === null && username) {
      try {
        const res = await axios.get(`http://localhost:5000/api/playlists/all?username=${username}&_t=${Date.now()}`);
        setPlaylists(Array.isArray(res.data) ? res.data : []);
      } catch {
        setPlaylists([]);
      }
    }
  };

  const addToPlaylist = async (e, pl) => {
    e.stopPropagation();
    try {
      await axios.post("http://localhost:5000/api/playlists/add_track", {
        playlist_id: pl._id,
        track: { ...track, file_url: track.file_url || track.preview_url },
      });
      setAddedTo(pl.name);
      setMenuOpen(false);
      window.dispatchEvent(new Event("libraryUpdate"));
      setTimeout(() => setAddedTo(null), 2000);
    } catch (err) {
      console.error("Failed to add to playlist", err);
      toast.error("Couldn't add to the playlist.");
    }
  };

  const mood = track.mood || track.mood_tags?.[0];

  return (
    <div
      onClick={onPlay}
      className={`group relative flex items-center gap-3 p-2 sm:p-2.5 rounded-lg cursor-pointer transition-colors ${
        isActive ? "bg-white/10" : "hover:bg-white/5"
      }`}
    >
      {index !== undefined && (
        <div className="w-6 text-center text-xs text-zinc-400 shrink-0 hidden sm:block">
          <span className="group-hover:hidden">{index + 1}</span>
          <span className="hidden group-hover:inline text-white">▶</span>
        </div>
      )}
      <img
        loading="lazy" decoding="async"
        src={track.cover_url || "/logo-small.png"}
        alt=""
        className="w-11 h-11 sm:w-12 sm:h-12 rounded object-cover bg-zinc-800 shrink-0"
      />
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-medium truncate ${isActive ? "text-gold-400" : "text-white"}`}>
          {track.track_name}
        </p>
        <p className="text-xs text-zinc-400 truncate">
          {addedTo ? <span className="text-gold-400">Added to {addedTo}</span> : track.artist_name}
        </p>
      </div>
      {mood && (
        <span className="hidden md:inline text-[10px] tracking-widest uppercase px-2 py-0.5 rounded-full border border-white/15 text-zinc-400 shrink-0">
          {mood}
        </span>
      )}
      {onToggleLike && (
        <button
          onClick={(e) => { e.stopPropagation(); onToggleLike(track); }}
          className={`p-2 shrink-0 transition-colors ${
            isLiked ? "text-gold-400" : "text-zinc-400 hover:text-white sm:opacity-0 sm:group-hover:opacity-100"
          }`}
          title={isLiked ? "Remove from Liked Songs" : "Save to Liked Songs"} aria-label={isLiked ? "Remove from Liked Songs" : "Save to Liked Songs"}
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24" fill={isLiked ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
          </svg>
        </button>
      )}
      {username && (
        <div className="relative shrink-0" ref={menuRef}>
          <button
            onClick={openMenu}
            className="p-2 text-zinc-400 hover:text-white sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
            title="Add to playlist" aria-label="Add to playlist"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
            </svg>
          </button>
          {menuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute right-0 top-full mt-1 z-30 w-52 max-h-60 overflow-y-auto rounded-xl border border-white/10 bg-zinc-900/95 backdrop-blur-xl shadow-2xl p-1"
            >
              <p className="px-3 py-2 text-[10px] uppercase tracking-widest text-zinc-400">Add to playlist</p>
              {playlists === null && <p className="px-3 py-2 text-xs text-zinc-400">Loading…</p>}
              {playlists?.length === 0 && (
                <p className="px-3 py-2 text-xs text-zinc-400">No playlists yet. Create one in Your Library.</p>
              )}
              {playlists?.map((pl) => (
                <button
                  key={pl._id}
                  onClick={(e) => addToPlaylist(e, pl)}
                  className="w-full text-left px-3 py-2 text-sm text-zinc-200 rounded-lg hover:bg-white/10 truncate"
                >
                  {pl.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
