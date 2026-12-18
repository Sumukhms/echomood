import { useState, useEffect, useRef } from "react";
import axios from "axios";
import { parseLRC } from "../utils/lrcParser";

const RESUME_FOLLOW_MS = 4000; // after the user scrolls, stop auto-following for a bit

/**
 * Lyrics that scroll with the song. Synced lyrics highlight the current line and,
 * when `onSeek` is given, any line can be tapped to jump there. Plain lyrics are
 * shown as text without fake highlighting.
 */
export default function LiveLyrics({ track, currentTime, onLineChange, onSeek }) {
  const [state, setState] = useState({ key: "", lines: [], synced: false, loading: false });
  const [following, setFollowing] = useState(true);
  const containerRef = useRef(null);
  const lineRefs = useRef([]);
  const resumeTimer = useRef(null);

  const trackKey = track ? `${track.track_name}|${track.artist_name}` : "";

  useEffect(() => {
    if (!track?.track_name || !track?.artist_name) return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- new song: clear the old lyrics first
    setState({ key: trackKey, lines: [], synced: false, loading: true });
    setFollowing(true);
    axios.get("http://localhost:5000/api/lyrics", {
      params: { track_name: track.track_name, artist_name: track.artist_name },
      signal: controller.signal,
    }).then((res) => {
      const synced = res.data?.success && res.data.syncedLyrics ? parseLRC(res.data.syncedLyrics) : [];
      const plain = !synced.length && res.data?.success && res.data.plainLyrics
        ? res.data.plainLyrics.split("\n").map((text) => ({ time: null, text: text.trim() }))
        : [];
      setState({ key: trackKey, lines: synced.length ? synced : plain, synced: synced.length > 0, loading: false });
    }).catch((err) => {
      if (axios.isCancel(err)) return;
      setState({ key: trackKey, lines: [], synced: false, loading: false });
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackKey]);

  const { lines, synced, loading } = state.key === trackKey ? state : { lines: [], synced: false, loading: true };

  let activeIndex = -1;
  if (synced) {
    for (let i = 0; i < lines.length && lines[i].time <= currentTime; i++) activeIndex = i;
  }

  const prevActive = useRef(-1);
  useEffect(() => {
    if (activeIndex === prevActive.current) return;
    prevActive.current = activeIndex;
    if (onLineChange && activeIndex >= 0) onLineChange(lines[activeIndex].text);
  }, [activeIndex, onLineChange, lines]);

  // Keep the current line centred, unless the user is reading elsewhere
  useEffect(() => {
    const container = containerRef.current;
    const el = lineRefs.current[activeIndex];
    if (!synced || !following || !container || !el) return;
    container.scrollTo({ top: Math.max(0, el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2), behavior: "smooth" });
  }, [activeIndex, synced, following]);

  useEffect(() => () => clearTimeout(resumeTimer.current), []);

  // Only real user input pauses auto-follow (our own smooth scrolling must not)
  const onUserScroll = () => {
    if (!synced) return;
    setFollowing(false);
    clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(() => setFollowing(true), RESUME_FOLLOW_MS);
  };

  if (loading) {
    return <div className="flex items-center justify-center h-64 text-zinc-400" role="status">Loading lyrics…</div>;
  }
  if (lines.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-64 text-zinc-500 text-center" role="status">
        <div className="text-lg mb-2" aria-hidden>🎵</div>
        <div>No lyrics found for this song</div>
      </div>
    );
  }

  const canSeek = synced && typeof onSeek === "function";
  return (
    <div className="relative h-full">
      {!synced && (
        <p className="meta text-center pt-3">These lyrics aren't timed to the song, so they won't scroll along.</p>
      )}
      <div
        ref={containerRef}
        onWheel={onUserScroll}
        onTouchMove={onUserScroll}
        onKeyDown={(e) => { if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(e.key)) onUserScroll(); }}
        className={`h-full max-h-[60vh] overflow-y-auto hide-scrollbar px-4 md:px-12 ${synced ? "py-[25vh]" : "py-6"} space-y-3`}
        aria-label="Lyrics"
      >
        {lines.map((line, index) => {
          const isActive = index === activeIndex;
          const isPast = synced && index < activeIndex;
          const cls = `block w-full text-left rounded-xl px-3 py-2 transition-all duration-500 ${
            isActive
              ? "text-2xl sm:text-3xl lg:text-4xl font-bold text-white bg-white/5"
              : synced
                ? `text-lg sm:text-xl font-semibold ${isPast ? "text-white/35" : "text-white/55"}`
                : "text-base sm:text-lg text-zinc-200"
          } ${canSeek ? "hover:text-white hover:bg-white/5 cursor-pointer" : ""}`;
          const text = line.text || "♪";
          return canSeek ? (
            <button
              key={index}
              ref={(el) => { lineRefs.current[index] = el; }}
              className={cls}
              aria-current={isActive ? "true" : undefined}
              onClick={() => { onSeek(line.time); setFollowing(true); }}
              title="Jump to this line"
            >
              {text}
            </button>
          ) : (
            <p key={index} ref={(el) => { lineRefs.current[index] = el; }} className={cls} aria-current={isActive ? "true" : undefined}>
              {text}
            </p>
          );
        })}
      </div>
      {synced && !following && (
        <button
          onClick={() => setFollowing(true)}
          className="btn-secondary absolute bottom-3 left-1/2 -translate-x-1/2 px-4 py-1.5 text-xs bg-zinc-950/90"
        >
          Back to current line
        </button>
      )}
    </div>
  );
}
