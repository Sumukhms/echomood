import { useState, useEffect, useCallback } from "react";
import axios from "axios";
import { NAV_ITEMS } from "./navItems";
import { toast } from "../toast";
import { t } from "../i18n";


export default function Sidebar({ username, activeTab, onNavigate, onSelectPlaylist, onLogout }) {
  const [playlists, setPlaylists] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [newName, setNewName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [isLoading, setIsLoading] = useState(Boolean(username));

  const fetchPlaylists = useCallback(async () => {
    try {
      const res = await axios.get(
        `http://localhost:5000/api/playlists/all?username=${username}`
      );
      setPlaylists(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error("Failed to load playlists:", err);
    } finally {
      setIsLoading(false);
    }
  }, [username]);

  useEffect(() => {
    // State is only set after the network reply (no cascading render); same pattern as useFavorites
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (username) fetchPlaylists();
    window.addEventListener('libraryUpdate', fetchPlaylists);
    return () => window.removeEventListener('libraryUpdate', fetchPlaylists);
  }, [username, fetchPlaylists]);

  const handleCreate = async (e) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    try {
      await axios.post("http://localhost:5000/api/playlists/create", {
        username,
        name: trimmed,
      });
      setNewName("");
      setIsCreating(false);
      fetchPlaylists();
    } catch (err) {
      console.error("Failed to create playlist:", err);
      toast.error("Couldn't create the playlist.");
    }
  };

  const handleSelect = (playlist) => {
    setActiveId(playlist._id);
    onSelectPlaylist?.(playlist);
  };

  return (
    <aside className="hidden md:flex flex-col w-60 lg:w-64 h-screen sticky top-0 border-r border-white/[0.06] bg-black p-4 gap-4 flex-shrink-0">
      <button onClick={() => onNavigate?.("home")} className="flex items-center gap-2 px-2 pt-1 text-left">
        <img src="/pwa-192x192.png" alt="" className="w-7 h-7 rounded-md" />
        <span className="font-serif italic text-2xl text-white">Echomood</span>
      </button>

      <nav className="flex flex-col gap-1">
        {NAV_ITEMS.map(({ id, label, icon }) => (
          <button
            key={id}
            aria-current={activeTab === id ? "page" : undefined}
            onClick={() => onNavigate?.(id)}
            className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
              activeTab === id ? "bg-white/10 text-white" : "text-zinc-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <span className={activeTab === id ? "text-gold-400" : ""}>{icon}</span>
            {t(label)}
          </button>
        ))}
      </nav>

      <div className="h-px bg-white/[0.06]" />

      <div className="flex items-center justify-between px-2">
        <h2 className="eyebrow">Your playlists</h2>
        {!isCreating && (
          <button onClick={() => setIsCreating(true)} className="btn-icon w-7 h-7 text-lg leading-none" title="New playlist" aria-label="New playlist">
            +
          </button>
        )}
      </div>

      {/* Create playlist */}
      {isCreating ? (
        <form onSubmit={handleCreate} className="flex flex-col gap-2">
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Playlist name…"
            className="input py-2"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              className="btn-primary flex-1 px-3 py-1.5"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => { setIsCreating(false); setNewName(""); }}
              className="btn-ghost flex-1 px-3 py-1.5"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {/* Playlist list */}
      <div className="flex flex-col flex-1 overflow-hidden">
        {isLoading && (
          <div className="flex flex-col gap-2 px-1 mt-2">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="w-full h-8 bg-white/5 rounded-lg animate-pulse" />
            ))}
          </div>
        )}
        {!isLoading && playlists.length === 0 && (
          <p className="meta px-2">No playlists yet. Use + to make one.</p>
        )}
        
        {!isLoading && playlists.length > 0 && (
          <div className="flex flex-col h-full gap-4">
            {/* Pinned Section */}
            {playlists.filter(p => p.is_pinned).length > 0 && (
              <div className="flex flex-col gap-1">
                <h3 className="meta px-3 mb-1">Pinned</h3>
                {playlists.filter(p => p.is_pinned).map(p => (
                  <button
                    key={p._id}
                    onClick={() => handleSelect(p)}
                    className={`text-left px-3 py-2 rounded-lg text-sm transition-all truncate flex items-center justify-between ${
                      activeId === p._id
                        ? "bg-white/10 text-white"
                        : "text-zinc-400 hover:text-white hover:bg-white/5"
                    }`}
                  >
                    <span className="truncate flex-1">{p.name}</span>
                    <span className="text-[10px] text-zinc-400 ml-2">📌</span>
                  </button>
                ))}
              </div>
            )}

            {/* Unpinned Section (Scrollable) */}
            {playlists.filter(p => !p.is_pinned).length > 0 && (
              <div className="flex flex-col gap-1 flex-1 min-h-0">
                <h3 className="meta px-3 mb-1">All playlists</h3>
                <div className="overflow-y-auto pr-1 flex flex-col gap-1 flex-1 scrollbar-thin scrollbar-thumb-zinc-700 scrollbar-track-transparent">
                  {playlists.filter(p => !p.is_pinned).map(p => (
                    <button
                      key={p._id}
                      onClick={() => handleSelect(p)}
                      className={`text-left px-3 py-2 rounded-lg text-sm transition-all truncate ${
                        activeId === p._id
                          ? "bg-white/10 text-white"
                          : "text-zinc-400 hover:text-white hover:bg-white/5"
                      }`}
                    >
                      {p.name}
                      {p.tracks?.length > 0 && (
                        <span className="ml-1 text-[10px] text-zinc-400">
                          ({p.tracks.length})
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Logout button at the bottom */}
      <div className="mt-auto pt-3 border-t border-white/[0.06]">
        <button onClick={onLogout} className="btn-ghost w-full justify-start text-zinc-400">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>
          {t("Log out")}
        </button>
      </div>
    </aside>
  );
}