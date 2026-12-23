import { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import TrackRow from "./TrackRow";
import useFavorites from "../hooks/useFavorites";
import { MOODS, getVibeGradient } from "./moods";

const SOURCE_LABEL = { text: "Typed", voice: "Voice", face: "Camera", tap: "Tapped" };
const moodLabel = (id) => MOODS.find((m) => m.id === id)?.label || (id ? id[0].toUpperCase() + id.slice(1) : "");
const moodEmoji = (id) => MOODS.find((m) => m.id === id)?.emoji || "🎵";

// Server timestamps are UTC without a zone marker
const parseUtc = (ts) => (ts ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? ts : `${ts}Z`) : null);
const dayKey = (d) => d.toLocaleDateString(undefined, { year: "numeric", month: "2-digit", day: "2-digit" });

function dayHeading(date, today) {
  const diff = Math.round((new Date(today.toDateString()) - new Date(date.toDateString())) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
}

/**
 * Mood Journal: every mood the AI DJ has picked up, when, and the songs you liked
 * for each mood. Replaces the scattered history / persona / Wrapped views.
 */
export default function Journal({ username, onPlayTrack, onStartMoodRadio, radioLoadingMood }) {
  const [history, setHistory] = useState(null);
  const [favorites, setFavorites] = useState([]);
  const [focusMood, setFocusMood] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [now] = useState(() => new Date());
  const { isLiked, toggleLike } = useFavorites(username);

  const load = useCallback(async () => {
    if (!username) return;
    try {
      const [h, f] = await Promise.all([
        axios.get("http://localhost:5000/api/mood/history"),
        axios.get(`http://localhost:5000/api/favorites/all?_t=${Date.now()}`),
      ]);
      setHistory(h.data?.history || []);
      setFavorites(f.data?.favorites || []);
      setLoadFailed(false);
    } catch (err) {
      console.error("Failed to load journal", err);
      setLoadFailed(true);
      setHistory((prev) => prev ?? []);
    }
  }, [username]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on user change
    load();
    window.addEventListener("libraryUpdate", load);
    window.addEventListener("moodLogged", load);
    return () => {
      window.removeEventListener("libraryUpdate", load);
      window.removeEventListener("moodLogged", load);
    };
  }, [load]);

  const entries = useMemo(
    () => (history || []).map((h) => ({ ...h, date: parseUtc(h.timestamp) })).filter((h) => h.date),
    [history]
  );

  const stats = useMemo(() => {
    if (entries.length === 0) return null;
    const counts = {};
    entries.forEach((e) => { counts[e.mood] = (counts[e.mood] || 0) + 1; });
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    // Streak: consecutive days (ending today or yesterday) with at least one check-in
    const days = new Set(entries.map((e) => dayKey(e.date)));
    let streak = 0;
    const cursor = new Date(now);
    if (!days.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);
    while (days.has(dayKey(cursor))) { streak += 1; cursor.setDate(cursor.getDate() - 1); }
    return {
      total: entries.length,
      top: sorted[0][0],
      breakdown: sorted.slice(0, 5).map(([mood, n]) => ({ mood, pct: Math.round((n / entries.length) * 100) })),
      streak,
    };
  }, [entries, now]);

  const timeline = useMemo(() => {
    const groups = [];
    entries.forEach((e) => {
      const key = dayKey(e.date);
      const last = groups[groups.length - 1];
      if (last && last.key === key) last.items.push(e);
      else groups.push({ key, date: e.date, items: [e] });
    });
    return groups;
  }, [entries]);

  const likedFor = useMemo(() => {
    const target = focusMood || stats?.top;
    if (!target) return [];
    return favorites.filter((t) => (t.mood || "").toLowerCase() === target ||
      (t.mood_tags || []).map((m) => String(m).toLowerCase()).includes(target));
  }, [favorites, focusMood, stats]);

  const shownMood = focusMood || stats?.top;

  if (history === null) {
    return (
      <div className="w-full max-w-4xl mx-auto animate-pulse space-y-4">
        <div className="h-9 w-48 rounded bg-white/5" />
        <div className="h-32 rounded-2xl bg-white/5" />
        <div className="h-48 rounded-2xl bg-white/5" />
      </div>
    );
  }

  if (loadFailed && entries.length === 0) {
    return (
      <div className="w-full max-w-4xl mx-auto pb-10 animate-fade-in">
        <h1 className="page-title mb-2">Mood Journal</h1>
        <div className="card mt-6 p-10 text-center">
          <h2 className="text-lg font-semibold text-white">Couldn't load your journal</h2>
          <p className="text-sm text-zinc-400 mt-1 mb-5">Check your connection, or the server may be waking up.</p>
          <button onClick={load} className="btn-secondary">Try again</button>
        </div>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="w-full max-w-4xl mx-auto pb-10 animate-fade-in">
        <h1 className="page-title mb-2">Mood Journal</h1>
        <div className="mt-6 rounded-2xl border border-dashed border-white/15 p-10 text-center">
          <p className="text-4xl mb-3">📓</p>
          <h2 className="text-lg font-semibold text-white">Your journal is empty</h2>
          <p className="text-sm text-zinc-400 mt-1 max-w-sm mx-auto">
            Every time you tell the AI DJ how you feel on Home (typing, voice or camera), it lands here,
            so you can see how your moods change and what music went with them.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-4xl mx-auto pb-10 animate-fade-in space-y-8">
      <div>
        <h1 className="page-title">Mood Journal</h1>
        <p className="text-sm text-zinc-400 mt-1">How you've been feeling, and the music that went with it.</p>
      </div>

      {/* Summary */}
      <section className="grid grid-cols-3 gap-3">
        {[
          { label: "Mood check-ins", value: stats.total },
          { label: "Most often", value: `${moodEmoji(stats.top)} ${moodLabel(stats.top)}` },
          { label: "Day streak", value: stats.streak ? `🔥 ${stats.streak}` : "0" },
        ].map(({ label, value }) => (
          <div key={label} className="card p-4">
            <p className="eyebrow">{label}</p>
            <p className="text-xl sm:text-2xl font-bold text-white mt-1 truncate">{value}</p>
          </div>
        ))}
      </section>

      {/* Mood mix — tap a mood to see your liked songs for it */}
      <section className="card-pad">
        <h2 className="text-sm font-semibold text-white mb-3">Your mood mix</h2>
        <div className="space-y-2">
          {stats.breakdown.map(({ mood, pct }) => (
            <button
              key={mood}
              onClick={() => setFocusMood(mood === focusMood ? null : mood)}
              className={`w-full flex items-center gap-3 text-xs rounded-lg px-2 py-1.5 transition-colors ${
                shownMood === mood ? "bg-white/10" : "hover:bg-white/5"
              }`}
            >
              <span className="w-24 text-left text-zinc-200">{moodEmoji(mood)} {moodLabel(mood)}</span>
              <span className="flex-1 h-2 rounded-full bg-white/10 overflow-hidden">
                <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: getVibeGradient(mood) }} />
              </span>
              <span className="w-9 text-right text-zinc-400">{pct}%</span>
            </button>
          ))}
        </div>
      </section>

      {/* What you liked for the selected mood */}
      <section>
        <div className="flex items-end justify-between gap-3 mb-3">
          <div>
            <h2 className="section-title">When you feel {moodLabel(shownMood).toLowerCase()}</h2>
            <p className="text-xs text-zinc-400">Songs you liked with this mood</p>
          </div>
          <button
            onClick={() => onStartMoodRadio?.(shownMood)}
            disabled={!!radioLoadingMood}
            className="btn-primary shrink-0 px-4 py-2"
          >
            {radioLoadingMood === shownMood ? "Starting…" : `▶ ${moodLabel(shownMood)} radio`}
          </button>
        </div>
        {likedFor.length === 0 ? (
          <p className="text-sm text-zinc-400 rounded-xl border border-dashed border-white/10 p-5">
            No liked songs for this mood yet. Tap the heart on songs you enjoy while this mood is playing.
          </p>
        ) : (
          <div className="flex flex-col">
            {likedFor.slice(0, 10).map((t, i) => (
              <TrackRow
                key={`${t.file_url}-${i}`}
                track={t}
                index={i}
                username={username}
                isLiked={isLiked(t)}
                onToggleLike={toggleLike}
                onPlay={() => onPlayTrack(t, likedFor)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Timeline */}
      <section>
        <h2 className="section-title mb-3">Timeline</h2>
        <div className="space-y-5">
          {timeline.map((group) => (
            <div key={group.key}>
              <p className="text-xs font-semibold uppercase tracking-widest text-zinc-400 mb-2">{dayHeading(group.date, now)}</p>
              <div className="space-y-1.5">
                {group.items.map((e, i) => (
                  <div key={i} className="card flex items-center gap-3 rounded-xl px-3 py-2.5">
                    <span className="w-9 h-9 shrink-0 rounded-lg flex items-center justify-center text-lg" style={{ background: getVibeGradient(e.mood) }}>
                      {moodEmoji(e.mood)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-white">{moodLabel(e.mood)}</p>
                      <p className="text-xs text-zinc-400">
                        {e.date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                        {SOURCE_LABEL[e.source] ? ` · ${SOURCE_LABEL[e.source]}` : ""}
                      </p>
                    </div>
                    <button
                      onClick={() => onStartMoodRadio?.(e.mood)}
                      disabled={!!radioLoadingMood}
                      className="chip shrink-0 px-3 py-1 text-xs"
                    >
                      Play again
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
