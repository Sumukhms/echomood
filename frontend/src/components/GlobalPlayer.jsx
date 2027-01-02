import { t } from "../i18n";
import { useEffect, useLayoutEffect, useRef, useState, useCallback } from "react";
import axios from "axios";
import { report } from "../usage";
import LiveLyrics from "./LiveLyrics";
import { apiBaseUrl } from "../api";
import { toast } from "../toast";
import { shareMix } from "../shareMix";

function formatTime(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "0:00";
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function isYouTube(url) {
  return (
    typeof url === "string" &&
    (url.includes("youtube.com") || url.includes("youtu.be") || url.includes("youtube.com/embed/"))
  );
}

// Session cache of YouTube lookups (track|artist -> Promise<{videoId, reason}>); the server keeps
// the permanent cache, this just avoids repeat round trips while the app is open.
// Only definite answers are kept: a quota/network miss is retried on the next play.
const videoLookups = new Map();
const lookupKey = (t) => `${t?.track_name || ""}|${t?.artist_name || ""}`.toLowerCase();

function resolveVideo(track, prefetch = false) {
  if (/^[A-Za-z0-9_-]{11}$/.test(track.video_id || "")) {
    return Promise.resolve({ videoId: track.video_id });
  }
  const key = lookupKey(track);
  if (!videoLookups.has(key)) {
    videoLookups.set(key, axios
      .get("http://localhost:5000/api/music/resolve", { params: { track: track.track_name, artist: track.artist_name || "", prefetch: prefetch ? 1 : 0 }, timeout: 15000 })
      .then((res) => {
        if (res.data?.video_id) return { videoId: res.data.video_id };
        if (res.data?.reason !== "not_found") videoLookups.delete(key);
        return { videoId: null, reason: res.data?.reason || "error" };
      })
      .catch(() => {
        videoLookups.delete(key);
        return { videoId: null, reason: "error" };
      }));
  }
  return videoLookups.get(key);
}

// Repeat-one, or repeat-all with a single track: replay the current song instead of advancing
const MAX_AUTO_SKIPS = 5;
const UNAVAILABLE_MESSAGES = {
  not_found: "No full version found, skipping",
  quota: "Today's new-song limit is reached, skipping to saved songs",
};

const FLAT_EQ = { 60: 0, 230: 0, 910: 0, 3600: 0, 14000: 0 };
const MOOD_EQ = {
  energetic: { 60: 8, 230: 4, 910: 0, 3600: 2, 14000: 2 },
  party: { 60: 8, 230: 4, 910: 0, 3600: 2, 14000: 2 },
  calm: { 60: -2, 230: -1, 910: 0, 3600: -4, 14000: -6 },
  sleepy: { 60: -2, 230: -1, 910: 0, 3600: -4, 14000: -6 },
  focused: { 60: 0, 230: 2, 910: -6, 3600: 2, 14000: 0 },
  "lo-fi": { 60: 0, 230: 2, 910: -6, 3600: 2, 14000: 0 },
  happy: { 60: 2, 230: 2, 910: 2, 3600: 6, 14000: 6 },
};

const shouldRestartCurrent = (repeatMode, queueLength) =>
  repeatMode === 2 || (repeatMode === 1 && queueLength <= 1);

// Saving things needs an account; listening doesn't
const askForAccount = (reason) => window.dispatchEvent(new CustomEvent("echomood:need-account", { detail: reason }));

const hiddenOnPhone = () => document.hidden && window.matchMedia("(hover: none) and (pointer: coarse)").matches;

export default function GlobalPlayer({
  queue,
  currentTrackIndex,
  playNext,
  playPrevious,
  username,
  isShuffle,
  isEndlessSession,
  setIsShuffle,
  repeatMode,
  setRepeatMode,
  playTrackAtIndex,
  removeFromQueue,
  moveUpcoming,
  isGuest,
  covered = false, // something full-screen is on top: YouTube videos may not play out of sight
  hasNav = true,
  djNote,
  onDismissDjNote
}) {
  const audioRef = useRef(null);
  const playerRootRef = useRef(null);
  const videoCardRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioError, setAudioError] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);

  const [resolvedUrl, setResolvedUrl] = useState("");
  const [isLoadingYoutube, setIsLoadingYoutube] = useState(false);
  // "video" = full song via YouTube, "preview" = 30s clip fallback, "file" = uploaded/direct audio
  const [playbackSource, setPlaybackSource] = useState("file");
  // Shown when a song can't be played in full and is skipped
  const [unavailableNote, setUnavailableNote] = useState("");
  const autoSkipsRef = useRef(0);
  const videoSlotRef = useRef(null);
  const [videoRect, setVideoRect] = useState(null);
  const [showLyrics, setShowLyrics] = useState(false);

  const canvasRef = useRef(null);
  const animationRef = useRef(null);


  const [is8DEnabled] = useState(false); // no UI toggle yet
  const lyricColorRef = useRef("#d4af37");

  // New features state
  const [isLiked, setIsLiked] = useState(false);
  const [playlists, setPlaylists] = useState([]);
  const [showPlaylistMenu, setShowPlaylistMenu] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  // The full player is a step in the browser history, so the phone's Back button closes it
  const openFullPlayer = () => {
    window.history.pushState({ fullPlayer: true }, "");
    setIsFullScreen(true);
  };
  const closeFullPlayer = () => {
    if (window.history.state?.fullPlayer) window.history.back();
    else setIsFullScreen(false);
  };
  useEffect(() => {
    const onBack = () => setIsFullScreen(Boolean(window.history.state?.fullPlayer));
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);

  // Sleep Timer state
  // Sleep Timer state
  const [sleepTimer, setSleepTimer] = useState(null); // in minutes
  const [showSleepMenu, setShowSleepMenu] = useState(false);

  // Queue state
  const [showQueue, setShowQueue] = useState(false);

  // EQ state
  const [showEQ, setShowEQ] = useState(false);
  const [eqBands, setEqBands] = useState({ 60: 0, 230: 0, 910: 0, 3600: 0, 14000: 0 });



  const currentTrack = queue[currentTrackIndex] ?? null;

  const handleLyricChange = useCallback((lineText) => {
    if (!lineText) return;
    const text = lineText.toLowerCase();
    let newColor = "#d4af37"; // gold
    if (text.match(/\b(love|happy|smile|sun|bright|baby|yeah|beautiful|shine)\b/)) {
      newColor = "#ec4899"; // pink
    } else if (text.match(/\b(cry|sad|tear|alone|dark|broken|pain|hurt|die)\b/)) {
      newColor = "#3b82f6"; // blue
    } else if (text.match(/\b(jump|dance|fire|beat|party|go|loud|wild)\b/)) {
      newColor = "#22c55e"; // neon green
    }
    lyricColorRef.current = newColor;
  }, []);


  const trackUrl = currentTrack?.file_url || currentTrack?.preview_url || "";
  const isExternal = isYouTube(resolvedUrl);
  const isUpload = trackUrl.includes("/api/vault/stream/");
  const swipe = useRef(null);
  const started = useRef(false);
  const skipped = useRef(false);
  const requestedAt = useRef(0);
  const stalled = useRef(false);
  const markStall = useCallback(() => {
    if (started.current && !stalled.current) {
      stalled.current = true;
      report("stall");
    }
  }, []);
  const markStarted = useCallback(() => {
    stalled.current = false;
    if (started.current || !currentTrack) return;
    started.current = true;
    if (requestedAt.current) report("startup", { ms: Math.round(performance.now() - requestedAt.current) });
    report("start", { mood: currentTrack.mood || currentTrack.mood_tags?.[0],
      language: currentTrack.languages?.[0], video: currentTrack.video_id });
  }, [currentTrack]);
  const recorded = useRef(false);
  useEffect(() => {
    requestedAt.current = performance.now();
    stalled.current = false;
    recorded.current = false;
    started.current = false;
    skipped.current = false;
  }, [trackUrl, currentTrackIndex]);

  useEffect(() => {
    if (!username || !isPlaying || !currentTrack || !trackUrl || currentTime < 5 || recorded.current) return;
    recorded.current = true;
    axios.post("http://localhost:5000/api/listening/play", {
      track: { ...currentTrack, file_url: trackUrl },
      event: crypto.randomUUID(),
    }).then(() => window.dispatchEvent(new Event("trackPlayed")))
      .catch(() => console.warn("Could not save listening history"));
  }, [username, currentTrack, currentTime, isPlaying, trackUrl]);

  const ytPlayerRef = useRef(null);
  // Set once the current track has been advanced early (gapless), reset on track change
  const advanceTriggeredRef = useRef(false);
  // Latest props for long-lived YouTube player callbacks (which are created once per video)
  const latestRef = useRef({ playNext, repeatMode, queueLength: queue.length });
  useEffect(() => {
    latestRef.current = { playNext, repeatMode, queueLength: queue.length, isGuest, video: currentTrack?.video_id,
      canAdvance: currentTrackIndex + 1 < queue.length || isEndlessSession ||
        (queue.length > 1 && (repeatMode === 1 || isShuffle)) };
  });

  const skipTimer = useRef(null);
  const recover = useCallback((reason) => {
    if (advanceTriggeredRef.current) return;
    advanceTriggeredRef.current = true;
    report("failure", {reason, ...(reason === "video" && { video: latestRef.current.video })});
    setPlaybackSource("unavailable");
    setIsPlaying(false);
    const state = latestRef.current;
    if (!state.isGuest && state.canAdvance && autoSkipsRef.current < MAX_AUTO_SKIPS) {
      autoSkipsRef.current += 1;
      setUnavailableNote(UNAVAILABLE_MESSAGES[reason] || "Unavailable here, skipping...");
      skipTimer.current = setTimeout(() => latestRef.current.playNext(), 1100);
    } else {
      setUnavailableNote(reason === "quota" ? "Daily lookup limit reached. Try a saved song."
        : "Playback stopped. Choose another song.");
    }
  }, []);

  useEffect(() => () => clearTimeout(skipTimer.current), [trackUrl, currentTrackIndex]);

  // Web Audio API refs for Equalizer and Spatializer
  const audioCtxRef = useRef(null);
  const trackNodeRef = useRef(null);
  const biquadFilterRef = useRef(null);
  const stereoPannerRef = useRef(null);
  const analyserRef = useRef(null);

  // Fetch likes and playlists on mount or track change
  useEffect(() => {
    if (!username || !currentTrack) return;
    const fetchMeta = async () => {
      try {
        const [favRes, plRes] = await Promise.all([
          axios.get(`http://localhost:5000/api/favorites/all?username=${username}&_t=${Date.now()}`),
          axios.get(`http://localhost:5000/api/playlists/all?username=${username}&_t=${Date.now()}`)
        ]);
        if (plRes.data) setPlaylists(plRes.data);
        if (favRes.data?.success) {
          const trackUrl = currentTrack.file_url || currentTrack.preview_url;
          const liked = favRes.data.favorites.some(t => (t.file_url || t.preview_url) === trackUrl);
          setIsLiked(liked);
        }
      } catch (err) {
        console.error("Failed to fetch meta", err);
      }
    };
    fetchMeta();
  }, [username, currentTrack]);

  const fetchPlaylists = useCallback(async () => {
    if (!username) return;
    try {
      const plRes = await axios.get(`http://localhost:5000/api/playlists/all?username=${username}&_t=${Date.now()}`);
      if (plRes.data) setPlaylists(plRes.data);
    } catch (err) {
      console.error("Failed to fetch playlists for player", err);
    }
  }, [username]);

  // Playlists load with the first song (above); here we only keep them fresh.
  // No fetch at startup, so it can't compete with the first-songs request.
  useEffect(() => {
    window.addEventListener('libraryUpdate', fetchPlaylists);
    return () => window.removeEventListener('libraryUpdate', fetchPlaylists);
  }, [fetchPlaylists]);

  // Sleep timer: counts down once a minute and stops the music when it reaches zero
  const sleepRef = useRef(sleepTimer);
  useEffect(() => { sleepRef.current = sleepTimer; });
  const sleepOn = sleepTimer !== null;
  useEffect(() => {
    if (!sleepOn) return;
    const interval = setInterval(() => {
      const next = (sleepRef.current ?? 0) - 1;
      if (next > 0) {
        setSleepTimer(next);
        return;
      }
      // isPlaying=false only pauses the <audio> element; the YouTube player must be paused explicitly
      ytPlayerRef.current?.pauseVideo?.();
      setIsPlaying(false);
      setSleepTimer(null);
    }, 1000 * 60);
    return () => clearInterval(interval);
  }, [sleepOn]);

  const toggleLike = async () => {
    if (!currentTrack) return;
    if (!username) return askForAccount("Create a free account to save the songs you like.");
    const newLiked = !isLiked;
    setIsLiked(newLiked);
    try {
      if (newLiked) {
        await axios.post("http://localhost:5000/api/favorites/add", { username, track: currentTrack });
      } else {
        await axios.post("http://localhost:5000/api/favorites/remove", { username, file_url: currentTrack.file_url || currentTrack.preview_url });
      }
      window.dispatchEvent(new Event('libraryUpdate'));
    } catch (err) {
      console.error("Failed to toggle like", err);
      toast.error("Couldn't update Liked Songs.");
      setIsLiked(!newLiked); // Revert on failure
    }
  };

  const addToPlaylist = async (playlistId) => {
    if (!currentTrack) return;
    try {
      await axios.post("http://localhost:5000/api/playlists/add_track", {
        playlist_id: playlistId,
        track: currentTrack
      });
      setShowPlaylistMenu(false);
      window.dispatchEvent(new Event('libraryUpdate'));
      const name = playlists.find((p) => p._id === playlistId)?.name;
      toast.success(name ? `Added to ${name}` : "Added to playlist");
    } catch (err) {
      console.error("Failed to add to playlist", err);
      toast.error("Couldn't add to the playlist.");
    }
  };

  // Poll YouTube time (simulated +1 second)
  useEffect(() => {
    let interval;
    if (isExternal && isPlaying) {
      interval = setInterval(() => {
        setCurrentTime((prev) => {
          if (duration && prev >= duration) return prev;
          return prev + 1;
        });
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [isExternal, isPlaying, duration]);

  // Emit player state to parent (for party mode sync)
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('playerStateChange', {
      detail: { isPlaying, currentTime }
    }));
  }, [isPlaying, currentTime]);

  // Listen for sync commands from parent (for party mode guests)
  useEffect(() => {
    const handleSyncCommand = (e) => {
      const { isPlaying: hostPlaying, currentTime: hostTime } = e.detail;
      
      if (hostPlaying !== undefined && hostPlaying !== isPlaying) {
        if (hostPlaying) {
          if (audioRef.current) audioRef.current.play().catch(() => {});
          if (isExternal && ytPlayerRef.current?.playVideo) ytPlayerRef.current.playVideo();
          setIsPlaying(true);
        } else {
          if (audioRef.current) audioRef.current.pause();
          if (isExternal && ytPlayerRef.current?.pauseVideo) ytPlayerRef.current.pauseVideo();
          setIsPlaying(false);
        }
      }
      
      if (hostTime !== undefined && Math.abs(currentTime - hostTime) > 10) {
        if (audioRef.current) audioRef.current.currentTime = hostTime;
        if (isExternal && ytPlayerRef.current?.seekTo) ytPlayerRef.current.seekTo(hostTime, true);
        setCurrentTime(hostTime);
      }
    };
    window.addEventListener('partySyncCommand', handleSyncCommand);
    return () => window.removeEventListener('partySyncCommand', handleSyncCommand);
  }, [isPlaying, currentTime, isExternal]);

  // Smart Transitions: Auto Volume Fade Out / Fade In
  useEffect(() => {
    if (!isPlaying || !duration || isMuted) return;
    
    const FADE_DURATION = 3;
    let fadeMultiplier = 1;

    // Fade IN at the beginning
    if (currentTime < FADE_DURATION) {
      fadeMultiplier = Math.min(1, currentTime / FADE_DURATION);
    }
    // Fade OUT at the end
    else if (duration - currentTime < FADE_DURATION) {
      fadeMultiplier = Math.max(0, (duration - currentTime) / FADE_DURATION);
    }

    const actualVolume = volume * fadeMultiplier;

    if (isExternal && ytPlayerRef.current?.setVolume) {
      ytPlayerRef.current.setVolume(actualVolume * 100);
    } else if (audioRef.current) {
      audioRef.current.volume = actualVolume;
    }
  }, [currentTime, duration, volume, isMuted, isPlaying, isExternal]);



  // YouTube IFrame API Integration
  useEffect(() => {
    if (!isExternal || !resolvedUrl) return;

    let disposed = false;
    const timer = setTimeout(() => recover("timeout"), 18000);
    const initPlayer = () => {
      if (disposed) return;
      if (!window.YT || !window.YT.Player) return;
      
      const videoIdMatch = resolvedUrl.match(/(?:[?&]v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/);
      const videoId = videoIdMatch ? videoIdMatch[1] : null;

      if (!videoId) { clearTimeout(timer); recover("video"); return; }
      if (!ytPlayerRef.current) {
        ytPlayerRef.current = new window.YT.Player('yt-player-container', {
          height: '100%',
          width: '100%',
          videoId: videoId,
          playerVars: { autoplay: 1, controls: 0, playsinline: 1, origin: window.location.origin, enablejsapi: 1 },
          events: {
            onError: () => {
              clearTimeout(timer);
              if (!disposed) recover("video");
            },
            onReady: (event) => {
              clearTimeout(timer);
              if (disposed || advanceTriggeredRef.current) return;
              event.target.setVolume(isMuted ? 0 : volume * 100);
              if (hiddenOnPhone()) { setIsPlaying(false); return; }
              event.target.playVideo();
            },
            onStateChange: (event) => {
              if (disposed || advanceTriggeredRef.current) return;
              if (event.data === window.YT.PlayerState.BUFFERING) markStall();
              if (event.data === window.YT.PlayerState.PLAYING) {
                if (hiddenOnPhone()) { event.target.pauseVideo(); setIsPlaying(false); return; }
                markStarted();
                autoSkipsRef.current = 0;
                setUnavailableNote("");
                setIsPlaying(true);
                setDuration(event.target.getDuration());
                try {
                  // Handle gapless crossfade simulation for YouTube
                  const { playNext: next, repeatMode: rm, queueLength } = latestRef.current;
                  if (!advanceTriggeredRef.current && rm !== 2 && queueLength > 1 &&
                      event.target.getDuration() > 10 && event.target.getDuration() - event.target.getCurrentTime() < 2) {
                    advanceTriggeredRef.current = true;
                    next();
                  }
                } catch { /* player not ready */ }
              } else if (event.data === window.YT.PlayerState.ENDED) {
                if (advanceTriggeredRef.current) return;
                const { playNext: next, repeatMode: rm, queueLength } = latestRef.current;
                if (shouldRestartCurrent(rm, queueLength)) {
                  event.target.seekTo(0);
                  event.target.playVideo();
                } else {
                  setIsPlaying(false);
                  next();
                }
              } else if (event.data === window.YT.PlayerState.PAUSED) {
                setIsPlaying(false);
              }
            }
          }
        });
      }
    };

    if (window.YT && window.YT.Player) {
      initPlayer();
    } else {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      const firstScriptTag = document.getElementsByTagName('script')[0];
      if (firstScriptTag && firstScriptTag.parentNode) {
        firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
      } else {
        document.head.appendChild(tag);
      }
      window.onYouTubeIframeAPIReady = initPlayer;
    }

    return () => {
      disposed = true;
      clearTimeout(timer);
      if (window.onYouTubeIframeAPIReady === initPlayer) window.onYouTubeIframeAPIReady = undefined;
      if (ytPlayerRef.current && ytPlayerRef.current.destroy) {
        ytPlayerRef.current.destroy();
        ytPlayerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isExternal, resolvedUrl]);

  // YouTube's rules don't allow playing from a player that isn't on screen, so on phones
  // its songs pause when the app is hidden or the screen locks. Uploads keep playing.
  useEffect(() => {
    if (!isExternal) return;
    const pauseWhenHidden = () => {
      if (!hiddenOnPhone()) return;
      try { ytPlayerRef.current?.pauseVideo?.(); } catch { /* player not ready */ }
      setIsPlaying(false);
    };
    document.addEventListener("visibilitychange", pauseWhenHidden);
    return () => document.removeEventListener("visibilitychange", pauseWhenHidden);
  }, [isExternal]);

  useEffect(() => {
    if (!covered) return;
    ytPlayerRef.current?.pauseVideo?.();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- also pauses uploaded audio
    setIsPlaying(false);
  }, [covered]);

  const [prevTrackUrl, setPrevTrackUrl] = useState(null);
  if (trackUrl !== prevTrackUrl) {
    setPrevTrackUrl(trackUrl);
    setCurrentTime(0);
    setDuration(0);
    setAudioError(false);
    setIsPlaying(false);
    setResolvedUrl("");
    setIsLoadingYoutube(false);
  }

  // When track changes: resolve full song link from YouTube if it's a preview
  useEffect(() => {
    advanceTriggeredRef.current = false;
    if (!trackUrl) return;

    const trackPath = URL.canParse(trackUrl, apiBaseUrl) ? new URL(trackUrl, apiBaseUrl).pathname : "";
    if (trackPath.startsWith("/api/vault/stream/")) {
      const controller = new AbortController();
      let objectUrl;
      axios.get(apiBaseUrl + trackPath, { responseType: "blob", signal: controller.signal })
        .then(({ data }) => {
          if (controller.signal.aborted) return;
          objectUrl = URL.createObjectURL(data);
          setResolvedUrl(objectUrl);
          setPlaybackSource("file");
          setIsPlaying(true);
        })
        .catch(() => {
          if (!controller.signal.aborted) recover("file");
        });
      return () => {
        controller.abort();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }

    // Direct YouTube links (e.g. saved embeds) play as-is
    // (state is reset per track here; the effect is keyed on the track itself)
    if (isYouTube(trackUrl) || !currentTrack?.track_name) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setResolvedUrl(trackUrl);
      setPlaybackSource(isYouTube(trackUrl) ? "video" : "file");
      setIsPlaying(true);
      return;
    }

    // Catalogue songs play the full version from YouTube. Songs without one are skipped
    // (no 30-second previews), up to MAX_AUTO_SKIPS in a row so a bad run can't loop forever.
    setIsLoadingYoutube(true);
    let cancelled = false;
    resolveVideo(currentTrack).then(({ videoId, reason }) => {
      if (cancelled) return;
      setIsLoadingYoutube(false);
      if (videoId) {
        setUnavailableNote("");
        setResolvedUrl(`https://www.youtube.com/watch?v=${videoId}`);
        setPlaybackSource("video");
        setIsPlaying(true);
        return;
      }
      recover(reason);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackUrl, currentTrackIndex]);

  // Full screen: lay the (never-moved) video over the artwork slot, tracking its size/position
  useLayoutEffect(() => {
    const slot = videoSlotRef.current;
    if (!isFullScreen || !isExternal || !slot) {
      const id = requestAnimationFrame(() => setVideoRect(null));
      return () => cancelAnimationFrame(id);
    }
    const measure = () => {
      const r = slot.getBoundingClientRect();
      setVideoRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };
    const frame = requestAnimationFrame(measure);
    const settle = setTimeout(measure, 550); // after the expand transition
    const ro = new ResizeObserver(measure);
    ro.observe(slot);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [isFullScreen, isExternal, showLyrics, showQueue]);

  // Halfway through a song, look up the next one so it starts instantly
  const pastHalfway = duration > 0 && currentTime > duration / 2;
  useEffect(() => {
    if (!pastHalfway || isGuest || isShuffle || repeatMode === 2) return;
    const next = queue[currentTrackIndex + 1];
    if (next?.track_name && !isYouTube(next.file_url || next.preview_url) && !(next.file_url || "").includes("/api/vault/")) resolveVideo(next, true);
  }, [pastHalfway, queue, currentTrackIndex, isGuest, isShuffle, repeatMode]);

  // Pause local audio when switching to external/YouTube
  useEffect(() => {
    if (isExternal) {
      audioRef.current?.pause();
    }
  }, [isExternal]);

  // Handle play/pause sync for HTML5 audio
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || isExternal || !resolvedUrl) return;
    if (isPlaying) {
      const playPromise = audio.play();
      if (playPromise !== undefined) {
        playPromise.catch((err) => {
          if (err.name !== "AbortError") {
            setIsPlaying(false);
          }
        });
      }
    } else {
      audio.pause();
    }
  }, [isPlaying, isExternal, resolvedUrl]);

  // Handle volume settings for local and YouTube audio with Fade In/Out
  useEffect(() => {
    let targetVol = volume;
    
    // Apply soft fade-in/out envelopes
    if (isPlaying && duration > 5) {
      if (currentTime <= 3) {
        targetVol = volume * (currentTime / 3);
      } else if (duration - currentTime <= 3) {
        targetVol = volume * (Math.max(0, duration - currentTime) / 3);
      }
    }
    
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : targetVol;
    }
    if (isExternal && ytPlayerRef.current?.setVolume) {
      ytPlayerRef.current.setVolume(isMuted ? 0 : targetVol * 100);
    }
  }, [volume, isMuted, resolvedUrl, isExternal, currentTime, duration, isPlaying]);

  // The audio graph is built once; it reads the EQ values current at that moment
  const eqBandsRef = useRef(eqBands);
  useEffect(() => { eqBandsRef.current = eqBands; });

  // Setup Web Audio API Equalizer & Analyser
  useEffect(() => {
    if (!audioRef.current) return;
    
    // Create AudioContext only once on first play
    if (isPlaying && !audioCtxRef.current) {
          const AudioContext = window.AudioContext || window.webkitAudioContext;
      audioCtxRef.current = new AudioContext();
      
      try {
        trackNodeRef.current = audioCtxRef.current.createMediaElementSource(audioRef.current);
        
        // 5-band EQ
        const bands = [60, 230, 910, 3600, 14000];
        const filters = bands.map(freq => {
          const filter = audioCtxRef.current.createBiquadFilter();
          filter.type = freq === 60 ? "lowshelf" : freq === 14000 ? "highshelf" : "peaking";
          filter.frequency.value = freq;
          filter.Q.value = 1;
          filter.gain.value = eqBandsRef.current[freq] || 0;
          return filter;
        });
        
        biquadFilterRef.current = filters; // Array of filters
        
        stereoPannerRef.current = audioCtxRef.current.createStereoPanner();
        analyserRef.current = audioCtxRef.current.createAnalyser();
        analyserRef.current.fftSize = 256;
        
        // Connect chain: source -> eq0 -> eq1 -> eq2 -> eq3 -> eq4 -> panner -> analyser -> destination
        trackNodeRef.current.connect(filters[0]);
        for (let i = 0; i < filters.length - 1; i++) {
          filters[i].connect(filters[i+1]);
        }
        filters[filters.length - 1].connect(stereoPannerRef.current);
        stereoPannerRef.current.connect(analyserRef.current);
        analyserRef.current.connect(audioCtxRef.current.destination);
      } catch (e) {
        console.warn("Audio routing already connected or failed:", e);
      }
    }
    
    if (isPlaying && audioCtxRef.current?.state === 'suspended') {
      audioCtxRef.current.resume();
    }
  }, [isPlaying]);

  // Update EQ when state changes
  useEffect(() => {
    if (!biquadFilterRef.current || !Array.isArray(biquadFilterRef.current)) return;
    const bands = [60, 230, 910, 3600, 14000];
    bands.forEach((freq, index) => {
      const filter = biquadFilterRef.current[index];
      if (filter) {
        filter.gain.value = eqBands[freq] || 0;
      }
    });
  }, [eqBands]);

  // Handle EQ preset
  const setEqPreset = (preset) => {
    switch(preset) {
      case 'bass': setEqBands({ 60: 6, 230: 4, 910: 0, 3600: -2, 14000: -2 }); break;
      case 'vocal': setEqBands({ 60: -2, 230: 0, 910: 4, 3600: 5, 14000: 2 }); break;
      case 'acoustic': setEqBands({ 60: 2, 230: 2, 910: 0, 3600: 3, 14000: 4 }); break;
      case 'flat': setEqBands({ 60: 0, 230: 0, 910: 0, 3600: 0, 14000: 0 }); break;
    }
  };

  // Apply a mood-based EQ preset whenever a new song starts
  const moodEqKey = currentTrack ? `${trackUrl}|${(currentTrack.mood || "calm").toLowerCase()}` : null;
  const [appliedMoodEq, setAppliedMoodEq] = useState(null);
  if (moodEqKey !== appliedMoodEq) {
    setAppliedMoodEq(moodEqKey);
    if (currentTrack) setEqBands(MOOD_EQ[(currentTrack.mood || "calm").toLowerCase()] || FLAT_EQ);
  }

  // Canvas Visualizer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    
    const resize = () => {
      canvas.width = canvas.offsetWidth;
      canvas.height = canvas.offsetHeight;
    };
    resize();
    window.addEventListener('resize', resize);
    
    const ctx = canvas.getContext('2d');
    let time = 0;

    const draw = () => {
      time += isPlaying ? 0.05 : 0.005; 
      
      // 8D Audio panning
      if (stereoPannerRef.current) {
        if (is8DEnabled) {
          // 8 second cycle
          stereoPannerRef.current.pan.value = Math.sin(Date.now() / 1273);
        } else {
          stereoPannerRef.current.pan.value = 0;
        }
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      let dataArray = null;
      if (analyserRef.current && isPlaying) {
        const bufferLength = analyserRef.current.frequencyBinCount;
        dataArray = new Uint8Array(bufferLength);
        analyserRef.current.getByteFrequencyData(dataArray);
      }
      
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = lyricColorRef.current;
        ctx.globalAlpha = isPlaying ? 0.15 + (i * 0.1) : 0.05;
        
        for (let x = 0; x <= canvas.width; x += 5) {
          // Map x coordinate to frequency bin index
          const bin = Math.min(127, Math.floor((x / canvas.width) * 128));
          const freqVal = dataArray ? dataArray[bin] : 0;
          
          // Amplification logic based on frequency value
          const yOffset = (freqVal / 255) * (40 + i * 20);
          const y = canvas.height / 2 + Math.sin(x * 0.02 + time + i) * (5 + yOffset);
          
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1.0;
      animationRef.current = requestAnimationFrame(draw);
    };

    draw();

    return () => {
      window.removeEventListener('resize', resize);
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [isPlaying, is8DEnabled]);

  // Next pressed early = "not for me": record a skip so recommendations leave this song out.
  // (Automatic advances at the end of a song are not skips.)
  const skipForward = useCallback(() => {
    const t = currentTrack;
    const early = started.current && !skipped.current && !isGuest && currentTime < 30;
    if (early) {
      skipped.current = true;
      report("skip");
    }
    if (early && username && t?.track_name && playbackSource === "video") {
      axios.post("http://localhost:5000/api/feedback", {
        track_name: t.track_name,
        artist_name: t.artist_name || "",
        mood: t.mood || t.mood_tags?.[0] || "",
        action: "skip",
      }).catch(() => { /* best effort */ });
    }
    playNext();
  }, [username, currentTrack, playbackSource, currentTime, isGuest, playNext]);

  // Listeners know better than titles: take this song out of the mood it was played for, and move on.
  const misfit = () => {
    if (!username) return askForAccount("Create a free account to fix songs that don't fit a mood.");
    const vote = { video_id: currentTrack.video_id, track_name: currentTrack.track_name, artist_name: currentTrack.artist_name || "", mood: currentTrack.mood };
    const send = (undo) => axios.post("http://localhost:5000/api/feedback/misfit", { ...vote, undo });
    send(false)
      .then(() => toast.success(t("This song won't play for this mood again."), {
        label: t("Undo"),
        run: () => send(true).then(() => toast(t("Song put back."))).catch(() => toast.error(t("Couldn't save that. Try again."))),
      }))
      .catch(() => toast.error(t("Couldn't save that. Try again.")));
    playNext();
  };

  const togglePlayback = useCallback(() => {
    if (!resolvedUrl) return;
    
    if (isExternal && ytPlayerRef.current) {
      if (isPlaying) ytPlayerRef.current.pauseVideo();
      else ytPlayerRef.current.playVideo();
    }
    
    setIsPlaying(prev => !prev);
  }, [resolvedUrl, isExternal, isPlaying]);

  // Global Keyboard Controls
  useEffect(() => {
    const handleKeyDown = (e) => {
      const activeEl = document.activeElement;
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.tagName === "SELECT" ||
          activeEl.isContentEditable)
      ) {
        return;
      }

      switch (e.code) {
        case "Space":
          e.preventDefault();
          if (!isGuest) togglePlayback();
          break;
        case "ArrowLeft":
          e.preventDefault();
          if (!isGuest) {
            setCurrentTime((prev) => {
              const next = Math.max(0, prev - 10);
              if (isExternal && ytPlayerRef.current?.seekTo) {
                ytPlayerRef.current.seekTo(next, true);
              } else if (audioRef.current) {
                audioRef.current.currentTime = next;
              }
              return next;
            });
          }
          break;
        case "ArrowRight":
          e.preventDefault();
          if (!isGuest) {
            setCurrentTime((prev) => {
              const next = Math.min(duration || 0, prev + 10);
              if (isExternal && ytPlayerRef.current?.seekTo) {
                ytPlayerRef.current.seekTo(next, true);
              } else if (audioRef.current) {
                audioRef.current.currentTime = next;
              }
              return next;
            });
          }
          break;
        case "ArrowUp":
          e.preventDefault();
          setVolume((prev) => {
            const next = Math.min(1.0, prev + 0.1);
            setIsMuted(false);
            if (audioRef.current) audioRef.current.volume = next;
            if (isExternal && ytPlayerRef.current?.setVolume) ytPlayerRef.current.setVolume(next * 100);
            return next;
          });
          break;
        case "ArrowDown":
          e.preventDefault();
          setVolume((prev) => {
            const next = Math.max(0.0, prev - 0.1);
            if (audioRef.current) audioRef.current.volume = next;
            if (isExternal && ytPlayerRef.current?.setVolume) ytPlayerRef.current.setVolume(next * 100);
            return next;
          });
          break;
        case "KeyM":
          setIsMuted((prev) => {
            const next = !prev;
            if (audioRef.current) audioRef.current.volume = next ? 0 : volume;
            if (isExternal && ytPlayerRef.current?.setVolume) ytPlayerRef.current.setVolume(next ? 0 : volume * 100);
            return next;
          });
          break;
        case "KeyN":
          e.preventDefault();
          if (!isGuest) skipForward();
          break;
        case "KeyP":
          e.preventDefault();
          if (!isGuest) playPrevious();
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [togglePlayback, duration, isExternal, skipForward, playPrevious, volume, isGuest]);

  const handleSeek = (e) => {
    const next = Number(e.target.value);
    setCurrentTime(next);
    
    if (isExternal && ytPlayerRef.current?.seekTo) {
      ytPlayerRef.current.seekTo(next, true);
    } else if (audioRef.current) {
      audioRef.current.currentTime = next;
    }
  };

  // ── Lock screen, notification shade and headphone buttons (Media Session API) ──
  // Only for the user's own uploads: YouTube songs must not be driven from a hidden player.
  const mediaActions = useRef({});
  useEffect(() => {
    mediaActions.current = {
      play: () => { if (!isPlaying) togglePlayback(); },
      pause: () => { if (isPlaying) togglePlayback(); },
      next: skipForward,
      previous: playPrevious,
      seek: (to) => handleSeek({ target: { value: Math.max(0, Math.min(duration || 0, to)) } }),
      position: () => currentTime,
    };
  });

  useEffect(() => {
    const ms = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!ms) return;
    const handlers = { play: "play", pause: "pause", nexttrack: "next", previoustrack: "previous",
      seekto: "seekto", seekbackward: "seekbackward", seekforward: "seekforward" };
    if (!currentTrack || !isUpload) {
      ms.metadata = null;
      ms.playbackState = "none";
      for (const action of Object.keys(handlers)) {
        try { ms.setActionHandler(action, null); } catch { /* action unsupported */ }
      }
      try { ms.setPositionState?.(); } catch { /* ignore */ }
      return;
    }
    const art = currentTrack.cover_url;
    try {
      ms.metadata = new window.MediaMetadata({
        title: currentTrack.track_name || "EchoMood",
        artist: currentTrack.artist_name || "",
        album: "EchoMood",
        artwork: [
          ...(art ? [{ src: art, sizes: "320x320" }] : []),
          { src: "/pwa-512x512.png", sizes: "512x512", type: "image/png" },
        ],
      });
    } catch { /* MediaMetadata unsupported */ }
    const act = (name) => (details) => {
      const a = mediaActions.current;
      if (name === "seekto") a.seek(details.seekTime);
      else if (name === "seekbackward") a.seek(a.position() - (details.seekOffset || 10));
      else if (name === "seekforward") a.seek(a.position() + (details.seekOffset || 10));
      else a[name]?.();
    };
    for (const [action, name] of Object.entries(handlers)) {
      // Party guests follow the host: no skipping or seeking from the lock screen either
      const allowed = !isGuest || action === "play" || action === "pause";
      try { ms.setActionHandler(action, allowed ? act(name) : null); } catch { /* action unsupported */ }
    }
  }, [currentTrack, isGuest, isUpload]);

  useEffect(() => {
    const ms = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!ms || !currentTrack || !isUpload) return;
    ms.playbackState = isPlaying ? "playing" : "paused";
  }, [isPlaying, currentTrack, isUpload]);

  // Keep the lock-screen progress bar in step (only when the numbers are valid)
  const wholeSecond = Math.floor(currentTime);
  useEffect(() => {
    const ms = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!isUpload || !ms?.setPositionState || !(duration > 0) || wholeSecond > duration) return;
    try { ms.setPositionState({ duration, position: wholeSecond, playbackRate: 1 }); } catch { /* ignore */ }
  }, [duration, wholeSecond, isUpload]);

  // Tell the page how much room the player (bar + docked video + DJ note) takes at the
  // bottom, so content is never hidden behind it. Exposed as the --player-space CSS variable.
  const hasQueue = queue.length > 0;
  useEffect(() => {
    const root = document.documentElement;
    const bar = playerRootRef.current;
    if (!hasQueue || !bar || isFullScreen) {
      if (!hasQueue) root.style.setProperty("--player-space", "0px");
      return;
    }
    const measure = () => {
      const card = videoCardRef.current;
      const cardSpace = card && !videoRect ? card.offsetHeight + 12 : 0; // mb-3 gap
      root.style.setProperty("--player-space", `${bar.offsetHeight + cardSpace}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(bar);
    if (videoCardRef.current) ro.observe(videoCardRef.current);
    return () => ro.disconnect();
  }, [hasQueue, isFullScreen, isExternal, videoRect, djNote]);

  if (!queue.length) return null;

  const canSkipBack = currentTrackIndex > 0;
  // Always allow skipping forward to trigger Smart Radio infinite music!
  const canSkipForward = true;

  const queueList = (
    <div className="flex flex-col gap-2 player-queue">
      <p className="queue-summary" aria-live="polite">{currentTrackIndex + 1} / {queue.length} · {queue.length - currentTrackIndex - 1} remaining</p>
      {queue.map((track, idx) => {
        const isActive = idx === currentTrackIndex;
        return (
          <div 
            key={idx}
            className={`flex items-center justify-between p-2 rounded-xl group transition-colors cursor-pointer ${ isActive ? 'bg-gold-500/10 border border-gold-500/30' : 'hover:bg-white/5 border border-transparent' }`}
          >
            <button className="flex flex-1 items-center gap-3 min-w-0 text-left"
              aria-current={isActive ? "true" : undefined} disabled={isGuest}
              aria-label={"Play " + track.track_name}
              onClick={() => playTrackAtIndex?.(idx)}>
              <div className="relative w-10 h-10 rounded-md overflow-hidden shrink-0">
                <img src={track.cover_url || '/covers/calm.png'} className="w-full h-full object-cover" />
                {isActive && (
                  <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                    <div className="flex gap-0.5 items-end h-3">
                      <div className="w-0.5 bg-gold-400 h-1 animate-[bounce_1s_infinite]"></div>
                      <div className="w-0.5 bg-gold-400 h-3 animate-[bounce_1s_infinite_0.2s]"></div>
                      <div className="w-0.5 bg-gold-400 h-2 animate-[bounce_1s_infinite_0.4s]"></div>
                    </div>
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <p className={`truncate text-sm font-medium ${isActive ? 'text-gold-400' : 'text-white'}`}>
                  {track.track_name}
                </p>
                <p className="truncate text-xs text-zinc-400">{track.artist_name}</p>
                {track.why && <p className="truncate text-[11px] text-zinc-400">{track.why}</p>}
              </div>
            </button>
            {!isGuest && moveUpcoming && idx > currentTrackIndex && (
              <div className="queue-actions">
                {idx > currentTrackIndex + 1 && <button title="Play next" aria-label={"Play next: " + track.track_name}
                  onClick={() => moveUpcoming(idx, currentTrackIndex + 1)}>Next</button>}
                {idx < queue.length - 1 && <button title="Move down" aria-label={"Move down: " + track.track_name}
                  onClick={() => moveUpcoming(idx, idx + 1)}>↓</button>}
              </div>
            )}
            {!isGuest && !isActive && removeFromQueue && (
              <button aria-label={"Remove from queue: " + track.track_name}
                onClick={(e) => { e.stopPropagation(); removeFromQueue(idx); }}
                className="p-2 text-zinc-400 hover:text-red-400 transition-all shrink-0"
              >
                ✕
              </button>
            )}
          </div>
        );
      })}
    </div>
  );

  const toggleLyrics = () => {
    if (!username) {
      askForAccount("Create a free account to see lyrics.");
      return false;
    }
    setShowLyrics(!showLyrics);
    return true;
  };

  const togglePlaylistMenu = (e) => {
    e.stopPropagation();
    if (!username) return askForAccount("Create a free account to make playlists.");
    setShowPlaylistMenu(!showPlaylistMenu);
  };



  return (
    <div data-mood={currentTrack?.mood || currentTrack?.mood_tags?.[0]} ref={playerRootRef} className={`studio-player fixed z-50 transition-all duration-500 ease-in-out ${isFullScreen ? 'inset-0 bg-black/95 ' : `${hasNav ? 'bottom-16' : 'bottom-0'} md:bottom-0 left-0 right-0 border-t border-white/10 bg-black/85 `}`}>
      {!isFullScreen && currentTrack && (
        <div aria-hidden className="studio-progress"><div style={{ width: duration ? Math.min(100, currentTime / duration * 100) + "%" : "0%" }} /></div>
      )}
      {isFullScreen && <div className="studio-now">Now playing · {currentTrackIndex + 1} of {queue.length}</div>}
      {/* Background Canvas Visualizer */}
      <canvas 
        ref={canvasRef} 
        className={`absolute inset-0 w-full h-full pointer-events-none mix-blend-screen z-[-1] transition-opacity duration-1000 ${isFullScreen ? 'opacity-80' : 'opacity-40'}`}
      />

      {isFullScreen && currentTrack?.cover_url && (
        <div 
          className="absolute inset-0 z-[-2] opacity-30 blur-3xl scale-110 bg-center bg-cover transition-all duration-1000"
          style={{ backgroundImage: `url(${currentTrack.cover_url})` }}
        />
      )}

      {/* Full Screen Dismiss Button */}
      {isFullScreen && (
        <button aria-label="Close full-screen player" onClick={closeFullPlayer} className="absolute top-6 left-6 text-white/50 hover:text-white p-2">
          <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path></svg>
        </button>
      )}

      {/* Lyrics Drawer (Only visible when not fullscreen, or overlaid in fullscreen) */}
      <div 
        className={`absolute bottom-full left-0 right-0 bg-zinc-950 border-t border-white/10 transition-all duration-500 overflow-hidden ${ showLyrics && !isFullScreen ? "max-h-[60vh] opacity-100" : "max-h-0 opacity-0 border-t-transparent" }`}
      >
        {showLyrics && !isFullScreen && currentTrack && (
          <div className="max-w-5xl mx-auto py-2 h-[60vh]">
            <LiveLyrics track={currentTrack} currentTime={currentTime} onLineChange={handleLyricChange} onSeek={isGuest ? undefined : (t) => handleSeek({ target: { value: t } })} />
          </div>
        )}
      </div>

      {/* Hidden audio element — only used for local mp3 tracks and proxied external tracks */}
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        src={!isExternal && resolvedUrl ? (resolvedUrl.startsWith("blob:") || resolvedUrl.includes("localhost") || resolvedUrl.startsWith("/") || resolvedUrl.includes("echomood-api") ? resolvedUrl : `${apiBaseUrl}/api/proxy/audio?url=${encodeURIComponent(resolvedUrl)}`) : undefined}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
        onTimeUpdate={(e) => {
          const newTime = e.currentTarget.currentTime || 0;
          setCurrentTime(newTime);
          const dur = e.currentTarget.duration;
          // Gapless playback simulation: advance ~2s early, exactly once per track.
          // Repeat-one and single-track queues are left to the natural `ended` event.
          if (
            !advanceTriggeredRef.current &&
            dur > 10 && dur - newTime < 2 &&
            repeatMode !== 2 && queue.length > 1 &&
            (currentTrackIndex < queue.length - 1 || repeatMode === 1)
          ) {
            advanceTriggeredRef.current = true;
            playNext();
          }
        }}
        onEnded={() => {
          if (advanceTriggeredRef.current) return; // already advanced early
          if (shouldRestartCurrent(repeatMode, queue.length)) {
            audioRef.current.currentTime = 0;
            audioRef.current.play().catch(e => console.log(e));
          } else {
            setIsPlaying(false);
            playNext();
          }
        }}
        onWaiting={markStall}
        onPlaying={() => { markStarted(); autoSkipsRef.current = 0; setUnavailableNote(""); }}
        onError={() => { if (!isExternal && resolvedUrl) { setAudioError(true); recover("file"); } }}
      />

      {/* YouTube player. YouTube's terms require it to stay visible (min 200x200), so it is
          docked above the player bar, or laid over the artwork slot in full screen. */}
      {isExternal && (
        <div
          ref={videoCardRef}
          className={videoRect ? "z-30 overflow-hidden rounded-2xl bg-black shadow-2xl"
            : "absolute bottom-full mb-3 left-2 right-2 md:left-auto md:right-4 md:w-[356px] aspect-video z-30 overflow-hidden rounded-xl border border-white/10 bg-black shadow-2xl"}
          style={videoRect ? { position: "fixed", ...videoRect } : undefined}
        >
          <div id="yt-player-container" className="w-full h-full"></div>
        </div>
      )}

      {/* AI DJ note: why this mix is playing */}
      {djNote && !isFullScreen && (
        <div className="max-w-6xl mx-auto px-4 pt-2 flex items-center gap-2 text-xs animate-fade-in">
          <span className="shrink-0 px-2 py-0.5 rounded-full bg-gold-500/15 text-gold-400 font-semibold text-[11px]">
            AI DJ{djNote.mood ? ` · ${djNote.mood}` : ""}
          </span>
          <p className="flex-1 min-w-0 truncate text-zinc-300" title={djNote.text}>{djNote.text}</p>
          <button onClick={onDismissDjNote} className="shrink-0 text-zinc-400 hover:text-white px-1" aria-label="Dismiss DJ note">✕</button>
        </div>
      )}

      <div className={`mx-auto px-4 ${isFullScreen ? `max-w-4xl h-full flex flex-col justify-center ${showLyrics || showQueue ? "pt-16 pb-4 md:py-20" : "py-20"}` : 'max-w-6xl py-3'}`}>
        {isFullScreen ? (
          /* FULLSCREEN PLAYER (Mobile and Desktop) */
          <div className="full-player flex-1 flex flex-col items-center justify-center animate-fade-in w-full max-w-xl mx-auto h-full">
            {/* Artwork (or the video, laid over this slot) */}
            {currentTrack && isExternal && (
              <div ref={videoSlotRef} className="w-full max-w-xl aspect-video mb-6 rounded-2xl bg-black/40" />
            )}
            {currentTrack && !isExternal && (
              <img 
                src={currentTrack.cover_url || '/logo-small.png'} 
                className={`w-64 h-64 sm:w-80 sm:h-80 object-cover rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.5)] mb-6 transition-all duration-300 ${showLyrics || showQueue ? 'hidden md:block' : 'block'}`}
                alt="cover"
              />
            )}

            {/* Live Lyrics in Full Screen */}
            {showLyrics && currentTrack && (
              <div className="w-full h-[40vh] min-h-[96px] overflow-hidden mb-6 relative z-10 bg-black/20 rounded-2xl p-4 border border-white/5">
                <LiveLyrics track={currentTrack} currentTime={currentTime} onLineChange={handleLyricChange} onSeek={isGuest ? undefined : (t) => handleSeek({ target: { value: t } })} />
              </div>
            )}

            {showQueue && (
              <div className="w-full h-[40vh] min-h-[96px] overflow-y-auto mb-6 relative z-10 bg-black/20 rounded-2xl p-3 border border-white/5 custom-scrollbar" aria-label="Up next">
                {queueList}
              </div>
            )}

            {/* Track metadata */}
            {currentTrack && (
              <div className="w-full flex items-center justify-between mb-6">
                <div className="min-w-0 text-left">
                  <h2 className="text-2xl sm:text-3xl font-bold text-white truncate">{currentTrack.track_name}</h2>
                  <p className="text-sm sm:text-base text-zinc-400 truncate mt-1">{currentTrack.artist_name}</p>
                  {currentTrack.why && <p className="text-xs text-zinc-400 mt-1"><span className="text-gold-400">{t("Why this song?")}</span> {currentTrack.why}</p>}
                  {currentTrack.mood && currentTrack.video_id && !isGuest && (
                    <button onClick={misfit} className="min-h-[36px] text-xs text-zinc-400 underline underline-offset-4 hover:text-white">
                      {t("Doesn't fit this mood")}
                    </button>
                  )}
                  {isLoadingYoutube ? <span className="block text-xs mt-1 text-zinc-400">Finding full song…</span> : unavailableNote && playbackSource === "unavailable" ? <span className="block text-xs mt-1 text-gold-400">{unavailableNote}</span> : null}
                </div>
                <button 
                  onClick={toggleLike}
                  aria-label="Like this song" aria-pressed={isLiked}
                  className={`text-2xl hover:scale-110 transition-transform ${isLiked ? 'text-red-500' : 'text-zinc-400 hover:text-white'}`}
                >
                  {isLiked ? '❤️' : '🤍'}
                </button>
              </div>
            )}

            {/* Scrubber Timeline */}
            <div className="w-full flex items-center gap-3 mb-6">
              <span className="text-xs text-zinc-400 w-10 text-right">{formatTime(currentTime)}</span>
              <input
                type="range" aria-label="Song position" aria-valuetext={`${formatTime(currentTime)} of ${formatTime(duration)}`}
                min={0}
                max={duration || 0}
                step={1}
                value={Math.min(currentTime, duration || 0)}
                onChange={handleSeek}
                disabled={isGuest || !currentTrack || (audioError && !isExternal)}
                className={`flex-1 h-1 bg-zinc-800 rounded-lg appearance-none accent-gold-500 ${isGuest ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
              />
              <span className="text-xs text-zinc-400 w-10">{formatTime(duration)}</span>
            </div>

            {/* Primary Controls Row */}
            <div className="w-full flex items-center justify-between mb-8 px-4">
              <button
                onClick={() => setIsShuffle(!isShuffle)}
                className={`p-2 rounded-full transition-colors ${isShuffle ? "text-gold-400" : "text-zinc-400 hover:text-white"}`}
                title="Shuffle" aria-label="Shuffle" aria-pressed={isShuffle}
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" /></svg>
              </button>

              <button aria-label="Previous song"
                onClick={playPrevious}
                disabled={isGuest || !canSkipBack}
                className="p-2 text-zinc-400 hover:text-white disabled:opacity-30 transition-colors"
              >
                <svg className="w-8 h-8 fill-current" viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z" /></svg>
              </button>

              <button
                onClick={togglePlayback}
                aria-label={isPlaying ? "Pause" : "Play"}
                disabled={isGuest || !currentTrack || isLoadingYoutube || (!isExternal && audioError)}
                className="w-16 h-16 flex items-center justify-center rounded-full bg-white text-black hover:scale-105 disabled:opacity-30 disabled:hover:scale-100 transition-all shadow-lg"
              >
                {isPlaying ? (
                  <svg className="w-8 h-8 fill-current" viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" /></svg>
                ) : (
                  <svg className="w-8 h-8 fill-current ml-1" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
                )}
              </button>

              <button aria-label="Next song"
                onClick={skipForward}
                disabled={isGuest || !canSkipForward}
                className="p-2 text-zinc-400 hover:text-white disabled:opacity-30 transition-colors"
              >
                <svg className="w-8 h-8 fill-current" viewBox="0 0 24 24"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" /></svg>
              </button>

              <button
                onClick={() => setRepeatMode((prev) => (prev + 1) % 3)}
                className={`p-2 rounded-full transition-colors ${repeatMode > 0 ? "text-gold-400" : "text-zinc-400 hover:text-white"}`}
                title={repeatMode === 2 ? "Repeat One" : repeatMode === 1 ? "Repeat All" : "Repeat Off"} aria-label={repeatMode === 2 ? "Repeat One" : repeatMode === 1 ? "Repeat All" : "Repeat Off"}
              >
                {repeatMode === 2 ? (
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /><text x="12" y="16" fontSize="8" fill="currentColor" textAnchor="middle" stroke="none">1</text></svg>
                ) : (
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                )}
              </button>
            </div>

            {/* Extra Options Row */}
            <div className="w-full flex items-center justify-around border-t border-white/10 pt-6">
              {/* Add to Playlist */}
              <div className="relative">
                <button 
                  onClick={togglePlaylistMenu}
                  className="w-10 h-10 rounded-full border border-zinc-700 flex items-center justify-center text-zinc-400 hover:text-white hover:border-white transition-colors"
                  title="Add to Playlist" aria-label="Add to Playlist"
                >
                  +
                </button>
                {showPlaylistMenu && (
                  <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-48 bg-zinc-900 border border-white/10 rounded-xl shadow-2xl py-2 z-50 animate-fade-in">
                    <p className="px-3 py-1 text-[11px] text-zinc-400">Add to Playlist</p>
                    {playlists.length === 0 ? (
                      <p className="px-3 py-2 text-xs text-zinc-400 italic">No playlists found</p>
                    ) : (
                      playlists.map(pl => (
                        <button 
                          key={pl._id}
                          onClick={() => addToPlaylist(pl._id)}
                          className="w-full text-left px-4 py-2 text-xs text-white hover:bg-gold-500 hover:text-black transition-colors truncate"
                        >
                          {pl.name}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Native OS Share Link */}
              <button
                onClick={() => shareMix({ name: currentTrack.track_name, tracks: [currentTrack] })}
                className="p-2 rounded-full transition-all text-zinc-400 hover:text-white hover:bg-white/10"
                title="Share this song" aria-label="Share this song"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" strokeLinecap="round" strokeLinejoin="round"/>
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </button>



              {/* Equalizer: works on uploads only, YouTube's sound can't be changed */}
              {!isExternal && (<button
                onClick={() => setShowEQ(!showEQ)}
                className={`p-2 rounded-full transition-all ${ showEQ ? "bg-white text-black " : "text-zinc-400 hover:text-white hover:bg-white/10" }`}
                title="Equalizer" aria-label="Equalizer"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M4 22v-6M4 8V2M12 22v-9M12 5V2M20 22v-12M20 6V2M1 14h6M9 11h6M17 8h6" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </button>)}

              {/* Up next */}
              <button
                onClick={() => { setShowQueue(!showQueue); setShowLyrics(false); }}
                aria-expanded={showQueue}
                className={`text-xs px-4 py-2 rounded-full transition-all ${ showQueue ? "bg-gold-500 text-black font-semibold" : "border border-zinc-700 text-zinc-400 hover:text-white" }`}
              >
                {t("Up next")}
              </button>

              {/* Lyrics Toggle */}
              <button
                onClick={() => { if (toggleLyrics()) setShowQueue(false); }}
                className={`text-xs px-4 py-2 rounded-full transition-all ${ showLyrics ? "bg-gold-500 text-black font-semibold" : "border border-zinc-700 text-zinc-400 hover:text-white" }`}
              >
                {t("Lyrics")}
              </button>

              {/* Sleep Timer */}
              <div className="relative">
                <button
                  onClick={() => setShowSleepMenu(!showSleepMenu)}
                  className={`text-2xl p-1 rounded-full transition-colors ${sleepTimer !== null ? 'text-gold-400' : 'text-zinc-400 hover:text-white'}`}
                  title={sleepTimer !== null ? `Sleep in ${sleepTimer}m` : "Sleep Timer"} aria-label={sleepTimer !== null ? `Sleep in ${sleepTimer}m` : "Sleep Timer"}
                >
                  🌙
                  {sleepTimer !== null && <span className="absolute -top-1 -right-2 text-[11px] bg-gold-500 text-black px-1 rounded-full font-bold">{sleepTimer}m</span>}
                </button>
                {showSleepMenu && (
                  <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-32 bg-zinc-900 border border-white/10 rounded-xl shadow-2xl py-2 z-50 animate-fade-in flex flex-col">
                    <p className="px-3 py-1 text-[11px] text-zinc-400">Sleep Timer</p>
                    {[15, 30, 60].map(mins => (
                      <button 
                        key={mins}
                        onClick={() => { setSleepTimer(mins); setShowSleepMenu(false); }}
                        className="text-left px-4 py-2 text-xs text-white hover:bg-gold-500 hover:text-black transition-colors"
                      >
                        {mins} Min
                      </button>
                    ))}
                    {sleepTimer !== null && (
                      <button 
                        onClick={() => { setSleepTimer(null); setShowSleepMenu(false); }}
                        className="text-left px-4 py-2 text-xs text-red-400 hover:bg-red-500 hover:text-black transition-colors border-t border-white/10 mt-1"
                      >
                        Off
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* COLLAPSED / BAR PLAYER */
          <>
            {/* 1. MOBILE MINI PLAYER (flex row under md width, hidden on md+) */}
            <div className="flex md:hidden items-center justify-between w-full relative">
              {/* Progress Line at top edge */}
              <div className="absolute -top-[14px] left-0 right-0 h-0.5 bg-zinc-800">
                <div 
                  className="h-full bg-gold-500 transition-all duration-300" 
                  style={{ width: `${duration ? (currentTime / duration) * 100 : 0}%` }}
                />
              </div>

              {/* Artwork & Info (Clicks to expand) */}
              <div 
                className="mini-art flex items-center gap-2 min-w-0 flex-1 cursor-pointer pr-1"
                role="button" tabIndex={0} aria-label="Open now playing"
                onKeyDown={e => {
                  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openFullPlayer(); }
                }}
                onTouchStart={e => { swipe.current = e.touches.length === 1 ? e.touches[0] : null; }}
                onTouchCancel={() => { swipe.current = null; }}
                onTouchEnd={e => {
                  const origin = swipe.current;
                  swipe.current = null;
                  if (!origin || isGuest || e.touches.length) return;
                  const dx = e.changedTouches[0].clientX - origin.clientX;
                  const dy = e.changedTouches[0].clientY - origin.clientY;
                  if (Math.abs(dx) < 56 || Math.abs(dx) < 2 * Math.abs(dy)) return;
                  if (dx < 0 && canSkipForward) skipForward();
                  if (dx > 0 && canSkipBack) playPrevious();
                }}
                onClick={openFullPlayer}
              >
                <img 
                  key={trackUrl} src={currentTrack?.cover_url || '/logo-small.png'}
                  alt=""
                  className="w-10 h-10 rounded object-cover shadow-sm bg-zinc-900 shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-xs text-white font-medium truncate">{currentTrack ? currentTrack.track_name : "No track playing"}</p>
                  <p className="text-[11px] text-zinc-400 truncate mt-0.5">{currentTrack?.artist_name}</p>
                  {isLoadingYoutube ? <span className="block text-[11px] text-zinc-400">Finding full song…</span> : unavailableNote && playbackSource === "unavailable" ? <span className="block text-[11px] text-gold-400">{unavailableNote}</span> : null}
                </div>
              </div>

              {/* Actions Row */}
              <div className="flex items-center shrink-0 mini-controls">
                <button type="button" aria-label="Open play queue" aria-expanded={showQueue}
                  className={showQueue ? "text-gold-400" : "text-zinc-300"}
                  onClick={() => { setShowLyrics(false); setShowQueue(!showQueue); }}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M3 5h18v2H3zm0 6h10v2H3zm0 6h10v2H3zm13-7 6 5-6 5z"/>
                  </svg>
                </button>
                <button 
                  onClick={toggleLike}
                  aria-label="Like this song" aria-pressed={isLiked}
                  className={`text-lg p-1 transition-transform ${isLiked ? 'text-red-500' : 'text-zinc-400'}`}
                >
                  {isLiked ? '❤️' : '🤍'}
                </button>
                <button
                  onClick={togglePlayback}
                  aria-label={isPlaying ? "Pause" : "Play"}
                  disabled={isGuest || !currentTrack || isLoadingYoutube || (!isExternal && audioError)}
                  className="w-9 h-9 flex items-center justify-center rounded-full bg-white text-black hover:scale-105 transition-all"
                >
                  {isPlaying ? (
                    <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" /></svg>
                  ) : (
                    <svg className="w-5 h-5 fill-current ml-0.5" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
                  )}
                </button>
                <button aria-label="Next song"
                  onClick={skipForward}
                  disabled={isGuest || !canSkipForward}
                  className="p-1 text-zinc-400 hover:text-white"
                >
                  <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" /></svg>
                </button>
              </div>
            </div>

            {/* 2. DESKTOP WIDE PLAYER BAR (hidden on mobile, flex on md+) */}
            <div className="hidden md:flex items-center justify-between w-full gap-4">
              {/* Left Column: Cover art, Title, Artist, Like */}
              <div className="flex items-center gap-3 w-64 min-w-0">
                <img 
                  src={currentTrack?.cover_url || '/logo-small.png'} 
                  alt="cover" 
                  className="w-14 h-14 rounded-xl shadow-lg object-cover cursor-pointer hover:opacity-80 transition-opacity shrink-0"
                  onClick={openFullPlayer}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] text-zinc-400 mb-0.5">{currentTrack?.mood || "Now playing"} · {currentTrackIndex + 1}/{queue.length}</p>
                  {currentTrack ? (
                    <>
                      <p className="text-sm text-white truncate font-medium">{currentTrack.track_name}</p>
                      <p className="text-xs text-zinc-400 truncate">{currentTrack.artist_name}</p>
                  {isLoadingYoutube ? <span className="block text-[11px] text-zinc-400">Finding full song…</span> : unavailableNote && playbackSource === "unavailable" ? <span className="block text-[11px] text-gold-400">{unavailableNote}</span> : null}
                    </>
                  ) : (
                    <p className="text-sm text-zinc-400">No track playing</p>
                  )}
                </div>
                <button 
                  onClick={toggleLike}
                  aria-label="Like this song" aria-pressed={isLiked}
                  className={`text-lg shrink-0 ml-2 transition-transform hover:scale-110 ${isLiked ? 'text-red-500' : 'text-zinc-400 hover:text-white'}`}
                  title={isLiked ? "Unlike" : "Like"}
                >
                  {isLiked ? '❤️' : '🤍'}
                </button>
              </div>

              {/* Center Column: Playback controls + Scrubber slider */}
              <div className="flex-1 max-w-xl flex flex-col items-center gap-1.5">
                {/* Control buttons */}
                <div className="flex items-center gap-5">
                  <button
                    onClick={() => setIsShuffle(!isShuffle)}
                    className={`p-1 rounded-full transition-colors ${isShuffle ? "text-gold-400" : "text-zinc-400 hover:text-white"}`}
                    title="Shuffle" aria-label="Shuffle" aria-pressed={isShuffle}
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" /></svg>
                  </button>

                  <button aria-label="Previous song"
                    onClick={playPrevious}
                    disabled={isGuest || !canSkipBack}
                    className="p-1 text-zinc-400 hover:text-white disabled:opacity-30 transition-colors"
                  >
                    <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z" /></svg>
                  </button>

                  <button
                    onClick={togglePlayback}
                    aria-label={isPlaying ? "Pause" : "Play"}
                    disabled={isGuest || !currentTrack || isLoadingYoutube || (!isExternal && audioError)}
                    className="w-10 h-10 flex items-center justify-center rounded-full bg-white text-black hover:scale-105 disabled:opacity-30 disabled:hover:scale-100 transition-all"
                  >
                    {isPlaying ? (
                      <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" /></svg>
                    ) : (
                      <svg className="w-5 h-5 fill-current ml-0.5" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
                    )}
                  </button>

                  <button aria-label="Next song"
                    onClick={skipForward}
                    disabled={isGuest || !canSkipForward}
                    className="p-1 text-zinc-400 hover:text-white disabled:opacity-30 transition-colors"
                  >
                    <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" /></svg>
                  </button>

                  <button
                    onClick={() => setRepeatMode((prev) => (prev + 1) % 3)}
                    className={`p-1 rounded-full transition-colors ${repeatMode > 0 ? "text-gold-400" : "text-zinc-400 hover:text-white"}`}
                    title={repeatMode === 2 ? "Repeat One" : repeatMode === 1 ? "Repeat All" : "Repeat Off"} aria-label={repeatMode === 2 ? "Repeat One" : repeatMode === 1 ? "Repeat All" : "Repeat Off"}
                  >
                    {repeatMode === 2 ? (
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /><text x="12" y="16" fontSize="8" fill="currentColor" textAnchor="middle" stroke="none">1</text></svg>
                    ) : (
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                    )}
                  </button>
                </div>

                {/* Scrubber slider */}
                <div className="w-full flex items-center gap-3">
                  <span className="text-[11px] text-zinc-400 w-8 text-right shrink-0">{formatTime(currentTime)}</span>
                  <input
                    type="range" aria-label="Song position" aria-valuetext={`${formatTime(currentTime)} of ${formatTime(duration)}`}
                    min={0}
                    max={duration || 0}
                    step={1}
                    value={Math.min(currentTime, duration || 0)}
                    onChange={handleSeek}
                    disabled={!currentTrack || (audioError && !isExternal)}
                    className="w-full h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-gold-500"
                  />
                  <span className="text-[11px] text-zinc-400 w-8 shrink-0">{formatTime(duration)}</span>
                </div>
              </div>

              {/* Right Column: Playlist, Lyrics, Sleep, Volume, Fullscreen */}
              <div className="flex items-center gap-3 w-80 justify-end shrink-0">
                {/* Playlist add */}
                <div className="relative">
                  <button 
                    onClick={togglePlaylistMenu}
                    className="w-8 h-8 rounded-full border border-zinc-700 flex items-center justify-center text-zinc-400 hover:text-white hover:border-white transition-colors"
                    title="Add to Playlist" aria-label="Add to Playlist"
                  >
                    +
                  </button>
                  {showPlaylistMenu && (
                    <div className="absolute bottom-full right-0 mb-2 w-48 bg-zinc-900 border border-white/10 rounded-xl shadow-2xl py-2 z-50 animate-fade-in">
                      <p className="px-3 py-1 text-[11px] text-zinc-400">Add to Playlist</p>
                      {playlists.length === 0 ? (
                        <p className="px-3 py-2 text-xs text-zinc-400 italic">No playlists found</p>
                      ) : (
                        playlists.map(pl => (
                          <button 
                            key={pl._id}
                            onClick={() => addToPlaylist(pl._id)}
                            className="w-full text-left px-4 py-2 text-xs text-white hover:bg-gold-500 hover:text-black transition-colors truncate"
                          >
                            {pl.name}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Lyrics toggle */}
                <button
                  onClick={() => setShowQueue(!showQueue)}
                  aria-expanded={showQueue}
                  className={`text-[11px] whitespace-nowrap px-3 py-1.5 rounded-full transition-all ${ showQueue ? "bg-gold-500 text-black font-semibold" : "border border-zinc-700 text-zinc-400 hover:text-white" }`}
                >
                  {t("Up next")}
                </button>
                <button
                  onClick={toggleLyrics}
                  className={`text-[11px] px-3 py-1.5 rounded-full transition-all ${ showLyrics ? "bg-gold-500 text-black font-semibold" : "border border-zinc-700 text-zinc-400 hover:text-white" }`}
                >
                  {t("Lyrics")}
                </button>

                {/* Sleep Timer */}
                <div className="relative">
                  <button
                    onClick={() => setShowSleepMenu(!showSleepMenu)}
                    className={`text-lg p-1 rounded-full transition-colors ${sleepTimer !== null ? 'text-gold-400' : 'text-zinc-400'}`}
                    title={sleepTimer !== null ? `Sleep in ${sleepTimer}m` : "Sleep Timer"} aria-label={sleepTimer !== null ? `Sleep in ${sleepTimer}m` : "Sleep Timer"}
                  >
                    🌙
                    {sleepTimer !== null && <span className="absolute -top-1 -right-2 text-[11px] bg-gold-500 text-black px-1 rounded-full font-bold">{sleepTimer}m</span>}
                  </button>
                  {showSleepMenu && (
                    <div className="absolute bottom-full right-0 mb-2 w-32 bg-zinc-900 border border-white/10 rounded-xl shadow-2xl py-2 z-50 animate-fade-in flex flex-col">
                      <p className="px-3 py-1 text-[11px] text-zinc-400">Sleep Timer</p>
                      {[15, 30, 60].map(mins => (
                        <button 
                          key={mins}
                          onClick={() => { setSleepTimer(mins); setShowSleepMenu(false); }}
                          className="text-left px-4 py-2 text-xs text-white hover:bg-gold-500 hover:text-black transition-colors"
                        >
                          {mins} Minutes
                        </button>
                      ))}
                      {sleepTimer !== null && (
                        <button 
                          onClick={() => { setSleepTimer(null); setShowSleepMenu(false); }}
                          className="text-left px-4 py-2 text-xs text-red-400 hover:bg-red-500 hover:text-black transition-colors border-t border-white/10 mt-1"
                        >
                          Turn Off
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Volume slider */}
                <div className="flex items-center gap-2 w-24">
                  <span className="text-[11px] text-zinc-400">{isMuted || volume === 0 ? "🔇" : "🔈"}</span>
                  <input
                    type="range" aria-label="Volume"
                    min="0"
                    max="1"
                    step="0.01"
                    value={isMuted ? 0 : volume}
                    onChange={(e) => {
                      setIsMuted(false);
                      setVolume(parseFloat(e.target.value));
                      if (ytPlayerRef.current && isExternal) ytPlayerRef.current.setVolume(e.target.value * 100);
                      if (audioRef.current) audioRef.current.volume = e.target.value;
                    }}
                    className="w-full h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-gold-500"
                  />
                </div>

                {/* Fullscreen Expand */}
                <button onClick={openFullPlayer} className="text-zinc-400 hover:text-white p-1" title="Full screen" aria-label="Open full-screen player">
                  ⛶
                </button>
              </div>
            </div>
          </>
        )}
      </div>
      {/* Up next, beside the docked video so it never covers it */}
      {showQueue && !isFullScreen && (
        <div className={`absolute bottom-24 right-4 ${isExternal ? "md:right-[388px]" : "md:right-8"} w-[26rem] max-w-[calc(100vw-2rem)] max-h-[60dvh] overscroll-contain overflow-y-auto bg-zinc-950/95 border border-white/10 rounded-2xl shadow-2xl p-4 z-20 animate-fade-in custom-scrollbar`}>
          <div className="flex items-center justify-between mb-4 pb-2 border-b border-white/10">
            <h3 className="text-white font-bold text-lg">{t("Up next")}</h3>
            <button aria-label="Close queue" onClick={() => setShowQueue(false)} className="min-w-11 min-h-11 text-zinc-400 hover:text-white">✕</button>
          </div>
          {queueList}
        </div>
      )}

      {/* EQ Panel */}
      {showEQ && !isExternal && (
        <div className="absolute bottom-24 right-4 md:right-32 w-80 max-w-[calc(100vw-2rem)] bg-zinc-950/95 border border-white/10 rounded-2xl shadow-2xl p-6 z-50 animate-fade-in">
          <div className="flex items-center justify-between mb-6 pb-2 border-b border-white/10">
            <h3 className="text-white font-bold text-lg">Equalizer</h3>
            <button aria-label="Close equalizer" onClick={() => setShowEQ(false)} className="text-zinc-400 hover:text-white">✕</button>
          </div>
          
          <div className="flex justify-between mb-8 gap-2">
            <button onClick={() => setEqPreset('flat')} className="px-3 py-1 rounded-full border border-white/10 text-xs hover:bg-white/10 transition-colors">Flat</button>
            <button onClick={() => setEqPreset('bass')} className="px-3 py-1 rounded-full border border-white/10 text-xs hover:bg-white/10 transition-colors">Bass</button>
            <button onClick={() => setEqPreset('vocal')} className="px-3 py-1 rounded-full border border-white/10 text-xs hover:bg-white/10 transition-colors">Vocal</button>
            <button onClick={() => setEqPreset('acoustic')} className="px-3 py-1 rounded-full border border-white/10 text-xs hover:bg-white/10 transition-colors">Acoustic</button>
          </div>

          <div className="flex justify-between h-40">
            {[60, 230, 910, 3600, 14000].map(freq => (
              <div key={freq} className="flex flex-col items-center gap-3">
                <div className="relative h-full flex items-center w-6">
                  <div className="absolute inset-0 w-1 bg-white/5 mx-auto rounded-full"></div>
                  <input
                    type="range" aria-label={`Equalizer ${freq >= 1000 ? freq / 1000 + " kHz" : freq + " Hz"}`}
                    min="-12"
                    max="12"
                    step="0.5"
                    value={eqBands[freq] || 0}
                    onChange={(e) => setEqBands(prev => ({...prev, [freq]: parseFloat(e.target.value)}))}
                    className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-32 h-1 bg-transparent appearance-none cursor-pointer -rotate-90 origin-center [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:shadow-lg"
                  />
                </div>
                <span className="text-[11px] text-zinc-400 font-medium">
                  {freq >= 1000 ? `${(freq/1000).toFixed(1)}k` : freq}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

    </div>
  );
}
