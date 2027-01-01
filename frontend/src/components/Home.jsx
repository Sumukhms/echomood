import { report } from "../usage";
import { homeGet } from "../api";
import { useDailyMix } from "./useMusic";
import ListeningRoom, { DailyArtwork } from "./ListeningRoom";
import MoodJourney from "./MoodJourney";
import { useEffect, useState, useMemo, useCallback, useRef } from "react";
import axios from "axios";
import MoodBar from "./MoodBar";
import { suggestForNow } from "../routines";
import { shareMix } from "../shareMix";
import ShareMood from "./ShareMood";
import TrackRow from "./TrackRow";
import useFavorites from "../hooks/useFavorites";
import { MOODS, getVibeGradient } from "./moods";
import { toast } from "../toast";
import { t } from "../i18n";
import FestivalMixes from "./FestivalMixes";
import useOccasions from "../hooks/useOccasions";

const DISCOVER_PAGE = 8;

// One tap for what you're doing. These aren't feelings, so they stay out of the Journal.
const MOMENTS = [
  { id: "commute", label: "Commute", emoji: "🚌", mood: "happy" },
  { id: "study", label: "Study", emoji: "📚", mood: "focused" },
  { id: "gym", label: "Gym", emoji: "💪", mood: "energetic" },
  { id: "unwind", label: "Unwind", emoji: "🛋️", mood: "calm" },
];

const generateMixName = (mood) => {
  const m = mood?.toLowerCase() || "";
  const prefixes = ["Midnight", "Neon", "Velvet", "Golden", "Astral", "Electric", "Silent", "Echoing", "Vibrant", "Deep", "Crystal"];
  const nouns = {
    happy: ["Sunshine", "Vibes", "Groove", "Glow", "Breeze"],
    sad: ["Tears", "Shadows", "Rain", "Echoes", "Melancholy"],
    energetic: ["Pulse", "Surge", "Fire", "Storm", "Rush"],
    calm: ["Whispers", "Breeze", "Waves", "Zen", "Horizons"],
    focused: ["Flow", "Mind", "Clarity", "Zone", "Currents"],
    romantic: ["Heartbeats", "Blush", "Embrace", "Desire", "Sparks"],
  };
  const suffix = nouns[m] || ["Mix", "Session", "Journey", "Soundscape", "Aura"];
  return `${prefixes[Math.floor(Math.random() * prefixes.length)]} ${suffix[Math.floor(Math.random() * suffix.length)]}`;
};

const greetingFor = (date) => {
  const h = date.getHours();
  if (h < 5) return "Late night vibes";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
};

const TUNE_OPTIONS = [
  { id: "calmer", label: "Calmer", icon: "🌙" },
  { id: "energy", label: "More energy", icon: "⚡" },
  { id: "happier", label: "Happier", icon: "☀️" },
  { id: "moodier", label: "Moodier", icon: "🌧️" },
];

function unpackFeed(data) {
  if (!data?.songs || !data?.shelves) return data?.library ?? {};
  const songs = data.songs.map(song => {
    const id = song.video_id;
    if (!id || song.file_url) return song;
    return { ...song, file_url: "https://www.youtube.com/watch?v=" + id,
      cover_url: song.cover_url ?? ("https://i.ytimg.com/vi/" + id + "/mqdefault.jpg") };
  });
  return Object.fromEntries(Object.entries(data.shelves).map(([name, ids]) =>
    [name, ids.map(index => songs[index])]));
}

export default function Home({ initialFeed, currentUser, userProfile, onPlayTrack, onMoodDetected, onStartMoodRadio, radioLoadingMood, currentTrack, nowMood, onTuneMix, tuneTargets, tuneLoading }) {
  const username = currentUser?.username;
  const mix = useDailyMix(username);
  const [artistRequest, setArtistRequest] = useState(null);
  const [complete, setComplete] = useState(false);
  const [hasReleases, setHasReleases] = useState(false);
  const [libraryData, setLibraryData] = useState(() => unpackFeed(initialFeed));
  const [isLoading, setIsLoading] = useState(!initialFeed);
  const [error, setError] = useState("");
  const [activePlaylist, setActivePlaylist] = useState(null);
  const [aiMix, setAiMix] = useState(null);
  const [sharing, setSharing] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [savingName, setSavingName] = useState(null);
  const [vibeHistory, setVibeHistory] = useState([]);
  const occasions = useOccasions(username);
  const [showTraditions, setShowTraditions] = useState(false);
  const [showJourney, setShowJourney] = useState(false);
  const [discoverCount, setDiscoverCount] = useState(DISCOVER_PAGE);
  const [greeting] = useState(() => greetingFor(new Date()));
  const { isLiked, toggleLike } = useFavorites(username);

  const fetchVibeHistory = useCallback(async () => {
    if (!username) return;
    try {
      const res = await axios.get(`http://localhost:5000/api/mood/history?username=${username}`);
      if (res.data?.success) setVibeHistory(res.data.history || []);
    } catch (err) {
      console.error("Failed to fetch vibe history", err);
    }
  }, [username]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on user change
    fetchVibeHistory();
  }, [fetchVibeHistory]);

  // Retry after a failure: automatically when the connection returns, or via the button
  const [retryKey, setRetryKey] = useState(0);
  const failedRef = useRef(false);
  useEffect(() => { failedRef.current = !!error; }, [error]);
  useEffect(() => {
    const onReconnect = () => { if (failedRef.current) setRetryKey((k) => k + 1); };
    window.addEventListener("echomood:reconnected", onReconnect);
    return () => window.removeEventListener("echomood:reconnected", onReconnect);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const load = async (preview, retry = true) => {
      try {
        return await homeGet("/library/home?compact=1&preview=" + (preview ? 1 : 0), controller.signal);
      } catch (err) {
        if (retry && !controller.signal.aborted && err.response?.status === 409 && err.response.data?.retry) {
          return load(preview, false);
        }
        throw err;
      }
    };
    const fetchLibrary = async () => {
      let displayed = false;
      try {
        const reuse = retryKey === 0 && initialFeed; // songs that arrived with the profile
        setIsLoading(!reuse);
        setError("");
        const data = reuse || (await load(true)).data;
        if (controller.signal.aborted) return;
        setComplete(!data.partial);
        setLibraryData(unpackFeed(data));
        if (data.partial) {
          displayed = true;
          setIsLoading(false);
          const full = await load(false);
          const shelves = unpackFeed(full.data);
          if (!controller.signal.aborted && Object.values(shelves).some(rows => rows.length)) {
            setLibraryData(shelves);
            setComplete(true);
          }
        }
      } catch {
        if (!controller.signal.aborted && !displayed) {
          setError(navigator.onLine === false
            ? "You're offline. Your home feed will load when you're back online."
            : "Couldn't load your home feed. The server may be waking up.");
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    };
    fetchLibrary();
    return () => controller.abort();
  }, [username, userProfile, initialFeed, retryKey]);

  // "Around this time you usually feel …", learned from this user's own check-ins
  const [suggestionNow] = useState(() => new Date());
  const routine = useMemo(() => suggestForNow(vibeHistory, suggestionNow), [vibeHistory, suggestionNow]);
  const routineMood = routine ? MOODS.find((m) => m.id === routine.mood) : null;

  // The AI result plays immediately as an endless mix; the card below lets you view or save it.
  const handleMoodResult = (mood, tracks, explanation, { felt = true } = {}) => {
    const mix = {
      name: generateMixName(mood),
      description: explanation || "A custom mix created by your AI DJ.",
      tracks,
      isAi: true,
      mood,
      felt,
    };
    setSharing(false);
    setCorrecting(false);
    setAiMix(mix);
    onPlayTrack(tracks[0], tracks, { isEndless: true, seedMood: mood, keepDjNote: true });
    onMoodDetected?.(mood, tracks, explanation);
    setTimeout(() => {
      fetchVibeHistory();
      window.dispatchEvent(new Event("moodLogged")); // refresh the Mood Journal
    }, 1000);
  };

  // The reading was wrong: fix it in the Journal and play the right mood instead
  const correctMood = async (mood) => {
    setAiMix(null);
    onStartMoodRadio?.(mood);
    try {
      await axios.post("http://localhost:5000/api/mood/correct", { mood });
      window.dispatchEvent(new Event("moodLogged"));
      fetchVibeHistory();
    } catch {
      toast.error("Couldn't fix the Journal entry.");
    }
  };

  const rateMix = async (rating) => {
    const mix_id = aiMix.tracks[0].mix_id;
    try {
      await axios.post("http://localhost:5000/api/listening/outcome", { mix_id, rating });
      setAiMix(current => current?.tracks[0]?.mix_id === mix_id ? { ...current, rating } : current);
      window.dispatchEvent(new Event("mixRated"));
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not save your rating.");
    }
  };

  const handleSave = async (playlist) => {
    if (!username || !playlist) return;
    setSavingName(playlist.name);
    try {
      const validCovers = ["happy", "sad", "energetic", "calm", "focused"];
      const coverName = validCovers.includes(playlist.mood?.toLowerCase()) ? playlist.mood.toLowerCase() : "calm";
      await axios.post("http://localhost:5000/api/playlists/save_ai", {
        username,
        name: playlist.name,
        tracks: playlist.tracks,
        cover_url: playlist.tracks?.find((t) => t.cover_url)?.cover_url || `/covers/${coverName}.png`,
      });
      window.dispatchEvent(new Event("libraryUpdate"));
      const mark = (p) => (p && p.name === playlist.name ? { ...p, isSaved: true } : p);
      setActivePlaylist(mark);
      setAiMix(mark);
    } catch (err) {
      console.error("Failed to save playlist", err);
      toast.error("Couldn't save this mix. Try again.");
    } finally {
      setSavingName(null);
    }
  };

  const isFeatured = (name) => name.startsWith("Your Daily Mix") || name.startsWith("This Is") || name === "Decade Throwbacks";
  const featuredMixes = Object.entries(libraryData).filter(([name, t]) => isFeatured(name) && Array.isArray(t) && t.length);
  const regularShelves = Object.entries(libraryData).filter(([name, t]) => !isFeatured(name) && name !== "Popular Artists" && Array.isArray(t) && t.length);
  const popularArtists = useMemo(() => libraryData["Popular Artists"] || [], [libraryData]);
  const artistList = useMemo(
    () => Array.from(new Map(popularArtists.map((t) => [t.artist_name, t])).values()),
    [popularArtists]
  );

  // A shuffled, de-duplicated pool of singles from the whole feed
  const discoverPool = useMemo(() => {
    const all = [];
    Object.values(libraryData).forEach((tracks) => { if (Array.isArray(tracks)) all.push(...tracks); });
    // eslint-disable-next-line react-hooks/purity -- reshuffled only when the feed changes
    const shuffled = all.sort(() => 0.5 - Math.random());
    const seen = new Set();
    return shuffled.filter((t) => {
      const key = (t?.track_name || "").toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [libraryData]);
  const discover = discoverPool.slice(0, discoverCount);

  const firstShelf = Object.entries(libraryData).find(([name, rows]) =>
    name !== "Popular Artists" && rows?.length && rows[0].file_url);
  const quickSongs = firstShelf?.[1] || [];
  const ready = !!(quickSongs.length && !isLoading);
  const finished = !!(ready && complete && hasReleases && mix?.tracks?.length);
  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => {
      const ms = Math.round(performance.now());
      report("songs", { ms });
      if (finished) report("home", { ms });
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, finished]);
  const currentKey = currentTrack?.file_url || currentTrack?.preview_url;
  const isCurrent = (t) => !!currentKey && (t.file_url || t.preview_url) === currentKey;

  const renderTrackList = (tracks) => (
    <div className="flex flex-col">
      {tracks.map((track, idx) => (
        <TrackRow
          key={`${track.track_name}-${track.artist_name}-${idx}`}
          track={track}
          index={idx}
          username={username}
          isActive={isCurrent(track)}
          isLiked={isLiked(track)}
          onToggleLike={toggleLike}
          onPlay={() => onPlayTrack(track, tracks)}
        />
      ))}
    </div>
  );

  const renderMixCard = (name, tracks, label = "Made For You") => {
    const covers = tracks.map((t) => t.cover_url).filter(Boolean).slice(0, 4);
    return (
      <div
        key={name}
        onClick={() => setActivePlaylist({ name, tracks, description: label === "Made For You" ? "Curated especially for you." : `Browse ${name}` })}
        className="group cursor-pointer min-w-0 p-2.5 rounded-xl hover:bg-white/5 transition-colors"
      >
        <div className="relative aspect-square w-full rounded-lg overflow-hidden bg-zinc-900 shadow-lg">
          <div className="w-full h-full grid grid-cols-2 grid-rows-2">
            {covers.map((c, i) => <img key={i} loading="lazy" decoding="async" src={c} alt="" className="w-full h-full object-cover" />)}
            {Array.from({ length: 4 - covers.length }).map((_, i) => <div key={`e${i}`} className="bg-zinc-800" />)}
          </div>
          <button
            onClick={(e) => { e.stopPropagation(); onPlayTrack(tracks[0], tracks); }}
            className="absolute bottom-2 right-2 w-10 h-10 rounded-full bg-gold-500 text-black flex items-center justify-center shadow-xl sm:opacity-0 sm:translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 transition-all hover:scale-105"
            title={`Play ${name}`} aria-label={`Play ${name}`}
          >
            <span className="ml-0.5">▶</span>
          </button>
        </div>
        <h4 className="mt-2.5 text-sm font-semibold text-white truncate">{name}</h4>
        <p className="text-xs text-zinc-400 mt-0.5 line-clamp-2">
          {tracks.slice(0, 3).map((t) => t.artist_name).join(", ")}
        </p>
      </div>
    );
  };

  const sectionTitle = "text-xl sm:text-2xl font-bold text-white mb-4";

  // ── Mix / playlist detail view ──────────────────────────────────────────
  if (activePlaylist) {
    const { name, description, tracks, isAi } = activePlaylist;
    const coverImage = tracks.find((t) => t.cover_url)?.cover_url;
    return (
      <div className="w-full max-w-6xl mx-auto pb-10 animate-fade-in">
        <button onClick={() => setActivePlaylist(null)} className="btn-ghost -ml-3 mb-4">
          <span>←</span> Back
        </button>

        <div className="flex flex-col md:flex-row items-center md:items-end text-center md:text-left gap-6 mb-8 pb-8 border-b border-white/10">
          <div className="w-44 h-44 md:w-52 md:h-52 shrink-0 rounded-lg overflow-hidden shadow-2xl bg-zinc-800">
            {coverImage
              ? <img src={coverImage} alt="" className="w-full h-full object-cover" />
              : <div className="w-full h-full" style={{ background: getVibeGradient(activePlaylist.mood) }} />}
          </div>
          <div className="min-w-0">
            <p className="eyebrow mb-2">{isAi ? "Your AI mix" : "Playlist"}</p>
            <h1 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold text-white tracking-tight mb-3 break-words">{name}</h1>
            <p className="text-zinc-400 text-sm">{description}</p>
            <p className="text-zinc-400 text-xs mt-2">{tracks.length} songs</p>
          </div>
        </div>

        <div className="mb-6 flex gap-3 items-center justify-center md:justify-start flex-wrap">
          <button
            onClick={() => onPlayTrack(tracks[0], tracks, isAi ? { isEndless: true, seedMood: activePlaylist.mood } : {})}
            className="w-14 h-14 flex items-center justify-center rounded-full bg-gold-500 text-black hover:bg-gold-400 hover:scale-105 transition shadow-lg"
            title={isAi ? "Play (keeps going with similar songs)" : "Play"} aria-label={isAi ? "Play (keeps going with similar songs)" : "Play"}
          >
            <span className="text-xl ml-1">▶</span>
          </button>
          {activePlaylist.isSaved ? (
            <span className="btn border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 px-5 py-2.5 cursor-default">✓ Saved to Library</span>
          ) : (
            <button
              onClick={() => handleSave(activePlaylist)}
              disabled={savingName === name}
              className="btn-secondary"
            >
              {savingName === name ? "Saving…" : "Save to Library"}
            </button>
          )}
          <button onClick={() => (activePlaylist.isAi ? setSharing(!sharing) : shareMix(activePlaylist))} className="btn-icon" title={activePlaylist.isAi ? "Share a picture card of this mix" : "Share"} aria-label="Share">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13" /></svg>
          </button>
        </div>

        {sharing && isAi && <div className="-mt-3 mb-6"><ShareMood mix={activePlaylist} onClose={() => setSharing(false)} /></div>}
        {renderTrackList(tracks)}
      </div>
    );
  }

  // ── Home feed ───────────────────────────────────────────────────────────
  return (
    <div className="w-full max-w-6xl mx-auto pb-10 animate-fade-in space-y-10">
      {/* Greeting + AI DJ */}
      <section className="studio-hero" data-mood={nowMood || mix?.mood}>
        <div className="studio-copy">
        <h1 className="page-title sm:text-4xl mb-1">
          {t(greeting)}{username ? `, ${username}` : ""}
        </h1>
        <div className="mb-4" />
        <MoodBar userProfile={userProfile} username={username} onResult={handleMoodResult} />

        {/* One swipeable row of moods; the user's usual mood for this time comes first */}
        <div className="flex gap-2 mt-4 pb-1 overflow-x-auto hide-scrollbar -mx-1 px-1">
          {(routineMood && !nowMood ? [routineMood, ...MOODS.filter((m) => m.id !== routineMood.id)] : MOODS).map(({ id, label, emoji }) => {
            const usual = routineMood && !nowMood && id === routineMood.id;
            return (
              <button
                key={id}
                onClick={() => onStartMoodRadio?.(id, { checkIn: true })}
                disabled={!!radioLoadingMood}
                className={`chip shrink-0 disabled:cursor-wait ${radioLoadingMood === id ? "chip-active" : ""} ${usual ? "border-gold-500/60" : ""}`}
                title={usual
                  ? `${routine.dayKind ? `On ${routine.dayKind} in the ${routine.part}` : `In the ${routine.part}`} you usually feel ${label.toLowerCase()} (${routine.count} of ${routine.total} check-ins)`
                  : `Play endless ${label.toLowerCase()} radio`}
              >
                <span>{emoji}</span>
                {radioLoadingMood === id ? t("Starting…") : t(label)}
                {usual && radioLoadingMood !== id && <span className="text-[11px] text-gold-400">· {t("usual")}</span>}
              </button>
            );
          })}
        </div>

        <div className="flex gap-2 mt-2 items-center overflow-x-auto hide-scrollbar -mx-1 px-1 pb-1" role="group" aria-label="Moments">
          {MOMENTS.map(({ id, label, emoji, mood }) => (
            <button key={id} onClick={() => onStartMoodRadio?.(mood, { moment: id })} disabled={!!radioLoadingMood}
              className="shrink-0 px-2.5 py-1 text-sm text-zinc-300 hover:text-white disabled:cursor-wait">
              {emoji} {radioLoadingMood === id ? t("Starting…") : t(label)}
            </button>
          ))}
          {occasions.traditions.length > 0 && (
            <button onClick={() => setShowTraditions(!showTraditions)} aria-expanded={showTraditions}
              className="shrink-0 px-2.5 py-1 text-sm text-zinc-300 hover:text-white">🙏 {t("Devotional")}</button>
          )}
        </div>
        {showTraditions && (
          <div className="flex flex-wrap gap-2 mt-2 animate-fade-in" role="group" aria-label="Devotional music">
            {occasions.traditions.map(({ id, name, emoji }) => (
              <button key={id} className="chip px-3 py-1 text-sm" disabled={!!radioLoadingMood} onClick={() => onStartMoodRadio?.("calm", { moment: id })}>
                {emoji} {radioLoadingMood === id ? t("Starting…") : name}
              </button>
            ))}
          </div>
        )}

        {/* Tune what's playing: nudges the current mix instead of a separate DJ page */}
        {nowMood && onTuneMix && (
          <div className="mt-4 flex flex-wrap items-center gap-2 animate-fade-in">
            <span className="meta text-zinc-400 mr-1">
              Playing a <span className="text-white capitalize">{nowMood}</span> mix · tune it:
            </span>
            {TUNE_OPTIONS.map(({ id, label, icon }) => (
              <button
                key={id}
                onClick={() => onTuneMix(id)}
                disabled={tuneLoading || !tuneTargets?.[id] || tuneTargets[id] === nowMood}
                title={tuneTargets?.[id] && tuneTargets[id] !== nowMood ? `Switch to a ${tuneTargets[id]} mix` : "Already as far as it goes"}
                className="chip px-3 py-1 text-xs disabled:cursor-not-allowed"
              >
                {icon} {t(label)}
              </button>
            ))}
            {tuneLoading && <span className="w-3.5 h-3.5 border-2 border-gold-500 border-t-transparent rounded-full animate-spin" />}
          </div>
        )}
        </div>
        <DailyArtwork mix={mix} onPlayTrack={onPlayTrack} />
      </section>

      <FestivalMixes festivals={occasions.festivals} loading={radioLoadingMood} onStart={(id) => onStartMoodRadio?.("calm", { moment: id })} />

      {!isLoading && quickSongs.length > 0 && (
        <section aria-label="Quick play" className="quick-play">
          <div className="room-title"><h2 className={sectionTitle}>{t("Quick play")}</h2>
            <button className="btn-ghost" onClick={() => onPlayTrack(quickSongs[0], quickSongs)}>{t("Play all")}</button>
          </div>
          <div className="recent-grid">
            {quickSongs.slice(0, 6).map(track => (
              <button key={track.file_url} aria-current={isCurrent(track) || undefined} onClick={() => onPlayTrack(track, quickSongs)}>
                <svg className="quick-play-icon" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="12" fill="currentColor"/><path d="M10 7v10l7-5z" fill="#141219"/>
                </svg>
                <img src={track.cover_url || "/logo-small.png"} width="48" height="48" alt="" />
                <span><strong>{track.track_name}</strong><small>{track.artist_name}</small></span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* AI mix result */}
      {aiMix && (
        <section
          className="relative overflow-hidden rounded-2xl p-5 sm:p-6 border border-white/10 animate-fade-in"
          style={{ background: `${getVibeGradient(aiMix.mood)}` }}
        >
          <div className="absolute inset-0 bg-black/55" />
          <div className="relative flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-white/75 mb-1">Playing your {aiMix.mood} mix</p>
              <h2 className="text-2xl font-bold text-white truncate">{aiMix.name}</h2>
              <p className="text-sm text-white/80 mt-1 line-clamp-2">{aiMix.description}</p>
              {aiMix.tracks[0]?.mix_id && (
                <div className="mt-3 flex gap-2 flex-wrap items-center text-sm">
                  How do you feel?
                  {["better", "same", "worse"].map(value => (
                    <button key={value} className={aiMix.rating === value ? "chip chip-active" : "chip"}
                      aria-pressed={aiMix.rating === value} onClick={() => rateMix(value)}>{value}</button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex gap-2 shrink-0">
              <button onClick={() => setActivePlaylist(aiMix)} className="btn bg-white text-black px-4 py-2 hover:bg-zinc-200">
                View songs
              </button>
              {aiMix.isSaved ? (
                <span className="btn bg-white/10 text-white px-4 py-2 cursor-default">✓ Saved</span>
              ) : (
                <button
                  onClick={() => handleSave(aiMix)}
                  disabled={savingName === aiMix.name}
                  className="btn border border-white/40 text-white px-4 py-2 hover:border-white hover:bg-white/10"
                >
                  {savingName === aiMix.name ? "Saving…" : "Save"}
                </button>
              )}
              <button
                onClick={() => setSharing(!sharing)}
                aria-expanded={sharing}
                className="btn border border-white/40 text-white px-4 py-2 hover:border-white hover:bg-white/10"
                title="Share a picture card of this mix"
              >
                Share card
              </button>
            </div>
          </div>
          {sharing && <div className="relative"><ShareMood mix={aiMix} onClose={() => setSharing(false)} /></div>}
          {aiMix.felt && (
            <div className="relative mt-3">
              {correcting ? (
                <div role="group" aria-label="Pick the right mood" className="flex flex-wrap gap-2 animate-fade-in">
                  {MOODS.filter((m) => m.id !== aiMix.mood).map(({ id, label, emoji }) => (
                    <button key={id} className="chip" onClick={() => correctMood(id)}>{emoji} {label}</button>
                  ))}
                </div>
              ) : (
                <button className="text-sm text-white/80 underline hover:text-white" onClick={() => setCorrecting(true)}>
                  Not {aiMix.mood}? Fix it
                </button>
              )}
            </div>
          )}
        </section>
      )}

      <ListeningRoom onReleases={setHasReleases} key={artistRequest?.key || "explore"} artistRequest={artistRequest} mix={mix}
        username={username} currentTrack={currentTrack} onPlayTrack={onPlayTrack} isLiked={isLiked} toggleLike={toggleLike} />

      {showJourney ? (
        <MoodJourney onPlayTrack={onPlayTrack} currentTrack={currentTrack} />
      ) : (
        <button
          onClick={() => setShowJourney(true)}
          className="card w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-2 transition-colors"
          aria-expanded="false"
        >
          <span className="text-xl" aria-hidden>🧭</span>
          <span className="flex-1 text-sm"><strong className="text-white">Mood Journey</strong><span className="text-zinc-400"> · from how you feel to how you want to feel</span></span>
          <span className="text-zinc-400" aria-hidden>›</span>
        </button>
      )}

      {isLoading && (
        <div className="animate-pulse grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="space-y-2">
              <div className="aspect-square rounded-lg bg-white/5" />
              <div className="h-3 bg-white/5 rounded w-3/4" />
            </div>
          ))}
        </div>
      )}

      {!isLoading && error && (
        <div className="p-8 text-center rounded-2xl border border-red-400/30 bg-red-500/10">
          <p className="text-red-200">{error}</p>
          <button onClick={() => setRetryKey((k) => k + 1)} className="btn-secondary mt-4">Try again</button>
        </div>
      )}


      {!isLoading && !error && (
        <>
          {featuredMixes.length + regularShelves.length > 0 && (
            <section>
              <h2 className={sectionTitle}>{t("Mixes for you")}</h2>
              <div className="flex overflow-x-auto gap-1 pb-2 hide-scrollbar snap-x -mx-2.5">
                {featuredMixes.map(([name, tracks]) => (
                  <div key={name} className="w-36 sm:w-44 shrink-0 snap-start">{renderMixCard(name, tracks)}</div>
                ))}
                {regularShelves.map(([name, tracks]) => (
                  <div key={name} className="w-36 sm:w-44 shrink-0 snap-start">{renderMixCard(name, tracks, "Category")}</div>
                ))}
              </div>
            </section>
          )}

          {artistList.length > 0 && (
            <section>
              <h2 className={sectionTitle}>{t("Popular Artists")}</h2>
              <div className="flex overflow-x-auto gap-2 pb-2 hide-scrollbar snap-x -mx-2.5">
                {artistList.map((track) => {

                  return (
                    <div
                      key={track.artist_name}
                      onClick={() => setArtistRequest({name: track.artist_name, key: Date.now()})}
                      className="group flex flex-col items-center gap-2 cursor-pointer w-32 sm:w-36 shrink-0 snap-start p-2.5 rounded-xl hover:bg-white/5 transition-colors"
                    >
                      <div className="w-full aspect-square rounded-full overflow-hidden shadow-lg">
                        {track.artist_image_url ? (
                          <img loading="lazy" src={track.artist_image_url} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full bg-surface-3 flex items-center justify-center text-4xl text-zinc-400 font-bold">
                            {track.artist_name?.charAt(0)}
                          </div>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-white text-center truncate w-full">{track.artist_name}</p>
                    </div>
                  );
                })}
              </div>
            </section>
          )}


          {discover.length > 0 && (
            <section>
              <div className="flex items-end justify-between mb-3">
                <h2 className={`${sectionTitle} mb-0`}>{t("Discover Songs")}</h2>
                <button
                  onClick={() => onPlayTrack(discover[0], discover)}
                  className="text-sm text-zinc-400 hover:text-white font-semibold"
                >
                  {t("Play all")}
                </button>
              </div>
              {renderTrackList(discover)}
              {discoverCount < discoverPool.length && (
                <button
                  onClick={() => setDiscoverCount((c) => c + DISCOVER_PAGE)}
                  className="mt-3 text-sm font-semibold text-zinc-400 hover:text-white"
                >
                  Show more
                </button>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
