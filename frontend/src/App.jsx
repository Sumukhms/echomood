import { lazy, Suspense, useState, useCallback, useEffect, useRef } from "react";
import axios from "axios";
import { homeGet, clearSession, readSession, sessionExpiredEvent } from "./api";
const Onboarding = lazy(() => import("./components/Onboarding"));
import GlobalPlayer from "./components/GlobalPlayer";
import AuthScreen from "./components/AuthScreen";
import GuestHome from "./components/GuestHome";
import SharedMix from "./components/SharedMix";
import MoodMatch from "./components/MoodMatch";
import { t, useUiLanguage } from "./i18n";
import Home from "./components/Home";
import Sidebar from "./components/Sidebar";
const Profile = lazy(() => import("./components/Profile"));
import Library from "./components/Library";
const Community = lazy(() => import("./components/Community"));
const Journal = lazy(() => import("./components/Journal"));
import Toaster from "./components/Toaster";
import ConnectionStatus from "./components/ConnectionStatus";
const SearchPage = lazy(() => import("./components/SearchPage"));
import { NAV_ITEMS } from "./components/navItems";
import { LANGUAGES } from "./components/languages";
import { toast, copyWithToast, shareOrCopy } from "./toast";
import { inviteLink } from "./shareMix";

// Normalise so GlobalPlayer always reads .file_url
function normaliseTrack(t) {
  return { ...t, file_url: t.file_url || t.preview_url || "" };
}

// Where each mood sits on the energy/vibe map the backend DJ uses (see /api/dj/next),
// so "Tune this mix" starts from the mood that's playing.
const MOOD_POINTS = {
  happy: [60, 85], calm: [20, 65], focused: [55, 50], energetic: [85, 50], party: [90, 80],
  romantic: [45, 60], nostalgic: [40, 25], sad: [20, 15], sleepy: [10, 45], angry: [85, 30],
};

// "Tune this mix": the neighbouring mood in each direction (same mood = already at the end)
const TUNE_MAP = {
  calmer: { party: "happy", energetic: "focused", angry: "energetic", happy: "calm", focused: "calm", romantic: "calm", nostalgic: "sad", calm: "sleepy", sad: "sleepy", sleepy: "sleepy" },
  energy: { sleepy: "calm", calm: "focused", sad: "nostalgic", nostalgic: "romantic", romantic: "happy", focused: "energetic", happy: "party", energetic: "party", angry: "energetic", party: "party" },
  happier: { sad: "nostalgic", nostalgic: "romantic", romantic: "happy", calm: "happy", focused: "happy", sleepy: "calm", angry: "energetic", energetic: "party", happy: "party", party: "party" },
  moodier: { party: "energetic", happy: "romantic", romantic: "nostalgic", nostalgic: "sad", calm: "sad", focused: "nostalgic", energetic: "angry", sleepy: "sad", angry: "angry", sad: "sad" },
};
const TUNE_FALLBACK = { calmer: "calm", energy: "energetic", happier: "happy", moodier: "sad" };

// One colour per mood, used for a soft glow at the top of the page (like a Spotify header)
const MOOD_TINT = {
  happy: "234,88,12", sad: "37,99,235", angry: "185,28,28", calm: "5,150,105", energetic: "219,39,119",
  romantic: "225,29,72", nostalgic: "202,138,4", focused: "124,58,237", party: "147,51,234", sleepy: "71,85,105",
};
const getMoodBackground = (mood) => {
  const rgb = MOOD_TINT[mood?.toLowerCase()];
  return rgb
    ? `radial-gradient(120% 60% at 50% 0%, rgba(${rgb},0.28) 0%, rgba(${rgb},0.08) 45%, rgba(9,9,11,0) 75%)`
    : "radial-gradient(120% 60% at 50% 0%, rgba(212,175,55,0.07) 0%, rgba(9,9,11,0) 70%)";
};

const Admin = lazy(() => import("./components/Admin"));
import ErrorBoundary from "./components/ErrorBoundary";
import { countVisit, djVoiceOn, report } from "./usage";

export default function App() {
  useUiLanguage(); // redraws the page when the menu language changes
  const [initialFeed, setInitialFeed] = useState(null);
  const [visited, setVisited] = useState({});
  const [adminUser, setAdminUser] = useState(null);
  const [systemActive, setSystemActive] = useState(false);
  const [detectedMood, setDetectedMood] = useState(null);
  const [aiExplanation, setAiExplanation] = useState(null);
  const [activeTab, setActiveTab] = useState("home");
  
  const [userProfile, setUserProfile] = useState(null);
  // False until we know whether this user still needs onboarding (avoids flashing it)
  const [profileChecked, setProfileChecked] = useState(false);
  const [radioLoadingMood, setRadioLoadingMood] = useState(null);
  const [currentUser, setCurrentUser] = useState(readSession);

  const [deferredPrompt, setDeferredPrompt] = useState(null);

  useEffect(() => {
    const handler = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
    }
  };


  // DJ Mode State
  const [djEnergy, setDjEnergy] = useState(50);
  const [djVibe, setDjVibe] = useState(50);
  const [djLoading, setDjLoading] = useState(false);

  const [queue, setQueue] = useState([]);
  const [currentTrackIndex, setCurrentTrackIndex] = useState(0);
  const [isEndlessSession, setIsEndlessSession] = useState(false);
  const [sessionMood, setSessionMood] = useState(null);
  const [sessionMoment, setSessionMoment] = useState(null); // "commute", "gym"… while one is playing

  // Links that open something: /m/<id> is a shared mix, /join/<code> a listening room
  const [sharedMixId, setSharedMixId] = useState(() => window.location.pathname.match(/^\/m\/([\w-]+)$/)?.[1] || null);
  const [invite, setInvite] = useState(() => window.location.pathname.match(/^\/join\/(\w{6})$/)?.[1].toUpperCase() || null);
  // /match/<id> opens someone's Mood Match; { id: null } starts a new one
  const [moodMatch, setMoodMatch] = useState(() => {
    const id = window.location.pathname.match(/^\/match\/([0-9a-f]{16})$/)?.[1];
    return id ? { id } : null;
  });
  const closeMoodMatch = () => {
    setMoodMatch(null);
    if (window.location.pathname.startsWith("/match/")) window.history.replaceState({}, "", "/");
  };
  const closeSharedMix = () => {
    setSharedMixId(null);
    window.history.replaceState({}, "", "/");
  };

  // Listening without an account
  const [guestLanguages, setGuestLanguages] = useState(() => {
    const songs = new URLSearchParams(window.location.search).get("songs"); // from a landing page
    if (LANGUAGES.includes(songs)) {
      localStorage.setItem("echomood_guest_languages", JSON.stringify([songs]));
      return [songs];
    }
    try { return JSON.parse(localStorage.getItem("echomood_guest_languages")) || ["Hindi"]; } catch { return ["Hindi"]; }
  });
  // Set while the sign-in screen is open: which form, and why it was asked for
  const [signIn, setSignIn] = useState(() => {
    if (invite) return { mode: "register", note: `Create a free account or log in to join room ${invite}.` };
    if (new URLSearchParams(window.location.search).has("play")) return { mode: "register", note: "Create a free account or log in to hear this song." };
    return null;
  });
  useEffect(() => {
    const ask = (e) => setSignIn({ mode: "register", note: e.detail });
    window.addEventListener("echomood:need-account", ask);
    return () => window.removeEventListener("echomood:need-account", ask);
  }, []);

  // Party Session State
  const [partyCode, setPartyCode] = useState(null);
  const [isHost, setIsHost] = useState(false);
  const [partyGuests, setPartyGuests] = useState([]);
  const [partyQueue, setPartyQueue] = useState([]);
  const [partyNowPlaying, setPartyNowPlaying] = useState(null);
  const [joinCode, setJoinCode] = useState("");
  const [partyError, setPartyError] = useState("");
  const [partyLoading, setPartyLoading] = useState(false);
  const [songRequest, setSongRequest] = useState("");
  const [requestLoading, setRequestLoading] = useState(false);
  const [searchSuggestions, setSearchSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  
  const [showParty, setShowParty] = useState(false);
  const [partyMessages, setPartyMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [partyHost, setPartyHost] = useState("Host");
  
  const partySyncRef = useRef(null);
  const syncFailCount = useRef(0);
  const searchDebounceRef = useRef(null);
  const globalPlayerStateRef = useRef({ isPlaying: false, currentTime: 0 });

  // Escape closes the "Listen together" panel
  useEffect(() => {
    if (!showParty) return;
    const onKey = (e) => { if (e.key === "Escape") setShowParty(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showParty]);

  // Listen for GlobalPlayer state changes
  useEffect(() => {
    const handleStateChange = (e) => {
      globalPlayerStateRef.current = e.detail;
    };
    window.addEventListener('playerStateChange', handleStateChange);
    return () => window.removeEventListener('playerStateChange', handleStateChange);
  }, []);

  // Deep-link pending play (for users who aren't logged in yet)
  // A shared ?play=<song> link: remembered at startup, played once signed in (effect below)
  const [pendingPlay, setPendingPlay] = useState(() => new URLSearchParams(window.location.search).get("play"));

  // Player Modes
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState(0); // 0: off, 1: all, 2: one

  useEffect(() => {
    if (currentUser?.username) {
      const controller = new AbortController();
      homeGet("/profile?home=1&compact=1", controller.signal)
        .then(res => {
          if (controller.signal.aborted) return;
          setInitialFeed(res.data.feed || null);
          setAdminUser(res.data.admin ? currentUser.username : null);
          report("visit");
          const prefs = res.data.preferences;
          if (prefs && prefs.languages && prefs.languages.length > 0) {
            setUserProfile({ ...prefs, is_public: res.data.is_public });
            setSystemActive(true);
            setActiveTab("home");
          }
        })
        .catch(err => { if (!controller.signal.aborted) console.error("Error fetching profile:", err); })
        .finally(() => { if (!controller.signal.aborted) setProfileChecked(true); });
      return () => controller.abort();
    }
  }, [currentUser]);

  // Remove ?play= from the address bar once read, so a reload doesn't replay it
  useEffect(() => {
    if (/^\/(m|join|match)\//.test(window.location.pathname)) countVisit("link");
    if (new URLSearchParams(window.location.search).has("lang")) window.history.replaceState({}, document.title, window.location.pathname);
    if (new URLSearchParams(window.location.search).has("play")) {
      countVisit("link");
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  // Replay pending deep-link after login + profile setup
  useEffect(() => {
    if (pendingPlay && currentUser?.username && systemActive === true) {
      axios.get(`http://localhost:5000/api/library/search?q=${encodeURIComponent(pendingPlay)}&username=${currentUser.username}`)
        .then(res => {
          if (res.data.success && res.data.results?.length > 0) {
            setQueue([normaliseTrack(res.data.results[0])]);
            setCurrentTrackIndex(0);
          }
        })
        .catch(err => console.error("Pending deep-link error:", err))
        .finally(() => setPendingPlay(null));
    }
  }, [pendingPlay, currentUser, systemActive]);

  const playTrackAtIndex = (index) => {
    setCurrentTrackIndex(index);
  };

  const startMoodMatch = () => {
    setMoodMatch({ id: null });
    setShowParty(false);
    window.scrollTo({ top: 0 });
  };
  const moveUpcoming = (from, to) => {
    if (from <= currentTrackIndex || to <= currentTrackIndex || from === to) return;
    setQueue(old => {
      if (!old[from] || !old[to]) return old;
      const next = old.slice();
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
    setIsShuffle(false);
  };
  const removeFromQueue = (index) => {
    setQueue(prev => prev.filter((_, i) => i !== index));
    if (index < currentTrackIndex) {
      setCurrentTrackIndex(prev => prev - 1);
    } else if (index === currentTrackIndex && index === queue.length - 1) {
      setCurrentTrackIndex(0);
    }
  };

  const handleLogout = useCallback(() => {
    clearSession();
    setCurrentUser(null);
    setSystemActive(false);
    setProfileChecked(false);
    setAdminUser(null);
    setInitialFeed(null);
    setVisited({});
    setUserProfile(null);
    setQueue([]);
    setSignIn(null);
    setMoodMatch((open) => (open?.id ? open : null)); // a link anyone can open may stay
    setSessionMoment(null);
    setAiExplanation(null);
    setDetectedMood(null);
    setActiveTab("home");
    setPartyCode(null);
    setPartyGuests([]);
    setPartyQueue([]);
    setPartyNowPlaying(null);
    setPartyMessages([]);
    setPartyHost("Host");
    setPartyError("");
  }, []);

  useEffect(() => {
    const onExpired = () => {
      handleLogout();
      setSignIn({ mode: "login", note: "You've been signed out. Log in to carry on." });
    };
    window.addEventListener(sessionExpiredEvent, onExpired);
    return () => window.removeEventListener(sessionExpiredEvent, onExpired);
  }, [handleLogout]);

  const playTrack = (trackList, startIndex, options = {}) => {
    if (!Array.isArray(trackList) || trackList.length === 0) return;
    const safeIndex = Math.max(0, Math.min(startIndex, trackList.length - 1));
    if (options.journey) {
      setIsShuffle(false);
      setRepeatMode(0);
    }
    setQueue(trackList.map(normaliseTrack));
    setCurrentTrackIndex(safeIndex);
    setIsEndlessSession(!!options.isEndless);
    setSessionMood(options.seedMood || null);
    setSessionMoment(options.moment || null);
    const point = MOOD_POINTS[options.seedMood];
    if (point) {
      setDjEnergy(point[0]);
      setDjVibe(point[1]);
    }
    // The AI DJ note belongs to the mix it introduced; drop it when something else plays
    if (!options.keepDjNote) setAiExplanation(null);
  };

  const requestMix = ({ seed_mood, previous, ...rest }) => currentUser
    ? axios.post("http://localhost:5000/api/radio/next", { seed_mood, previous, ...rest })
    : axios.post("http://localhost:5000/api/guest/mix", { mood: seed_mood, languages: guestLanguages, previous });

  const playNext = async () => {
    if (isShuffle && queue.length > 1) {
      let randomIndex = currentTrackIndex;
      while (randomIndex === currentTrackIndex) {
        randomIndex = Math.floor(Math.random() * queue.length);
      }
      setCurrentTrackIndex(randomIndex);
      return;
    }

    if (currentTrackIndex < queue.length - 1) {
      setCurrentTrackIndex((prev) => prev + 1);
    } else if (repeatMode === 1) {
      // Repeat All Mode
      setCurrentTrackIndex(0);
    } else if (isEndlessSession && queue.length > 0) {
      // Infinite "Smart Radio" / "Endless DJ" Mode: Fetch more tracks
      const currentTrack = queue[currentTrackIndex];
      const currentMood = sessionMood || currentTrack?.mood || (currentTrack?.mood_tags ? currentTrack.mood_tags[0] : "calm");
      try {
        const res = await requestMix({
          seed_mood: currentMood,
          moment: sessionMoment,
          previous: queue.slice(-30).map(t => t.file_url),
          seed_source: currentTrack?.source || ""
        });
        if (res.data?.success && res.data.tracks.length > 0) {
          const newTracks = res.data.tracks.map(normaliseTrack);
          setQueue(prev => [...prev, ...newTracks]);
          setCurrentTrackIndex(prev => prev + 1);
        } else {
          toast("That's every song in this mix for now.");
        }
      } catch (e) {
        console.error("Smart Radio failed:", e);
        toast.error("Couldn't load more songs for this mix.");
      }
    }
  };

  const playPrevious = () => {
    if (currentTrackIndex > 0) {
      setCurrentTrackIndex((prev) => prev - 1);
    } else if (repeatMode === 1) {
      setCurrentTrackIndex(queue.length - 1);
    }
  };

  // Single universal handler used by ALL panels
  // signature: handlePlay(clickedTrack, fullTrackList, options)
  const handlePlay = (clickedTrack, trackList, options = {}) => {
      const list = Array.isArray(trackList) ? trackList : [clickedTrack];
      const needle = clickedTrack.file_url || clickedTrack.preview_url;
      const idx = list.findIndex(
        (t) => (t.file_url || t.preview_url) === needle
      );
      playTrack(list, idx >= 0 ? idx : 0, options);
  };

  const handleOnboardingComplete = (preferences) => {
    setUserProfile(preferences);
    setSystemActive(true);
    setActiveTab("home");
  };

  const handleMoodDetected = (mood, _tracks, explanation) => {
    setDetectedMood(mood);
    setAiExplanation(explanation);
  };

  useEffect(() => {
    if (aiExplanation && djVoiceOn(currentUser?.username) && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(aiExplanation);
      
      const savedVoiceUri = localStorage.getItem(`echomood_voice_${currentUser?.username}`);
      const savedPitch = parseFloat(localStorage.getItem(`echomood_pitch_${currentUser?.username}`) || '1.0');
      const savedRate = parseFloat(localStorage.getItem(`echomood_rate_${currentUser?.username}`) || '1.0');

      if (savedVoiceUri) {
        const voice = window.speechSynthesis.getVoices().find(v => v.voiceURI === savedVoiceUri);
        if (voice) utterance.voice = voice;
      }
      
      utterance.pitch = savedPitch;
      utterance.rate = savedRate;
      window.speechSynthesis.speak(utterance);
    }
  }, [aiExplanation, currentUser]);

  // Party sync polling (every 4s) – must be before early return to preserve hook order
  useEffect(() => {
    if (partyCode) {
      syncFailCount.current = 0;
      const doSync = async () => {
        if (!partyCode) return;
        try {
          const currentTrack = queue[currentTrackIndex] || null;
          const payload = { code: partyCode, username: currentUser?.username };
          if (isHost && currentTrack) {
            payload.current_track = currentTrack;
            payload.is_playing = globalPlayerStateRef.current.isPlaying;
            payload.current_time = globalPlayerStateRef.current.currentTime;
          }
          const res = await axios.post("http://localhost:5000/api/party/sync", payload);
          if (res.data?.success) {
            syncFailCount.current = 0;
            const session = res.data.session;
            setPartyGuests(session.guests || []);
            setPartyQueue(session.queue || []);
            setPartyMessages(session.messages || []);
            setPartyHost(session.host || "Host");
            // Track what the host is playing
            if (session.current_track) {
              setPartyNowPlaying(session.current_track);
            }
            if (!isHost && session.current_track) {
              const hostTrack = session.current_track;
              const hostUrl = hostTrack.file_url || hostTrack.preview_url;
              const currentUrl = (queue[currentTrackIndex])?.file_url || (queue[currentTrackIndex])?.preview_url;
              
              let trackChanged = false;
              if (hostUrl && hostUrl !== currentUrl) {
                setQueue([normaliseTrack(hostTrack)]);
                setCurrentTrackIndex(0);
                trackChanged = true;
              }

              // Dispatch command to GlobalPlayer to sync time/play state
              window.dispatchEvent(new CustomEvent('partySyncCommand', {
                detail: {
                  isPlaying: session.is_playing,
                  currentTime: session.current_time,
                  trackChanged
                }
              }));
            }
          }
        } catch {
          syncFailCount.current += 1;
          if (syncFailCount.current >= 5) {
            if (partySyncRef.current) clearInterval(partySyncRef.current);
            setPartyCode(null);
            setIsHost(false);
            setPartyGuests([]);
            setPartyQueue([]);
            setPartyError("Connection lost. Party ended.");
            setTimeout(() => setPartyError(""), 4000);
          }
        }
      };
      doSync();
      partySyncRef.current = setInterval(doSync, 4000);
      return () => {
        if (partySyncRef.current) clearInterval(partySyncRef.current);
      };
    }
  }, [partyCode, isHost, queue, currentTrackIndex, currentUser]);

  const isDashboard = systemActive === true;
  const currentTrack = queue[currentTrackIndex] || null;

  const navigate = (tab) => {
    setVisited(old => old[tab] ? old : { ...old, [tab]: true });
    setActiveTab(tab);
    window.scrollTo({ top: 0 });
  };

  // One-tap mood radio, shared by Home chips, Search tiles and "Your vibe lately"
  const startMoodRadio = async (mood, { checkIn = false, moment = null } = {}) => {
    if (radioLoadingMood) return;
    setRadioLoadingMood(moment || mood);
    try {
      const res = await requestMix({
        seed_mood: mood,
        moment,
        check_in: checkIn, // a mood tapped on Home also goes in the Journal
      });
      if (checkIn) window.dispatchEvent(new Event("moodLogged"));
      if (res.data?.success && res.data.tracks?.length > 0) {
        playTrack(res.data.tracks, 0, { isEndless: true, seedMood: mood, moment });
        if (!currentUser) countVisit("guest_play");
        setDetectedMood(mood);
      } else {
        toast.error("No songs came back for that mood. Try another one.");
      }
    } catch (err) {
      console.error(`Failed to start ${mood} radio`, err);
      toast.error("Couldn't start that mood. Try again.");
    } finally {
      setRadioLoadingMood(null);
    }
  };

  const closeSignIn = () => {
    setSignIn(null);
    setPendingPlay(null);
    if (invite) {
      setInvite(null);
      window.history.replaceState({}, "", "/");
    }
  };

  const sharedMix = sharedMixId && (
    <SharedMix id={sharedMixId} onClose={closeSharedMix} onPlay={(track, tracks) => handlePlay(track, tracks)} />
  );

  const moodMatchCard = moodMatch && (
    <MoodMatch
      key={moodMatch.id || "new"}
      id={moodMatch.id}
      username={currentUser?.username}
      languages={currentUser ? userProfile?.languages || [] : guestLanguages}
      onPlay={(track, tracks) => handlePlay(track, tracks)}
      onClose={closeMoodMatch}
    />
  );

  if (!currentUser) {
    return (
      <>
        <GuestHome
          languages={guestLanguages}
          onLanguages={(next) => { setGuestLanguages(next); localStorage.setItem("echomood_guest_languages", JSON.stringify(next)); }}
          onMood={(mood) => startMoodRadio(mood)}
          loadingMood={radioLoadingMood}
          onSignIn={(mode) => setSignIn({ mode, note: "" })}
        >{sharedMix}{moodMatchCard}</GuestHome>
        <GlobalPlayer
          queue={queue}
          currentTrackIndex={currentTrackIndex}
          playNext={playNext}
          playPrevious={playPrevious}
          isShuffle={isShuffle}
          setIsShuffle={setIsShuffle}
          repeatMode={repeatMode}
          setRepeatMode={setRepeatMode}
          playTrackAtIndex={playTrackAtIndex}
          moveUpcoming={moveUpcoming}
          removeFromQueue={removeFromQueue}
          isEndlessSession={isEndlessSession}
          covered={!!signIn}
          hasNav={false}
        />
        {signIn && (
          <div className="fixed inset-0 z-[80] overflow-y-auto bg-zinc-950" role="dialog" aria-modal="true" aria-label="Sign in">
            <AuthScreen setAuth={setCurrentUser} initialMode={signIn.mode} note={signIn.note} onClose={closeSignIn} />
          </div>
        )}
        <Toaster />
        <ConnectionStatus />
      </>
    );
  }

  // ── Party Mode panel ────────────────────────────────────────────────────────
  const fetchDJTracksForParty = async (energy, vibe) => {
    if (!partyCode) return;
    setDjLoading(true);
    try {
      const res = await axios.post("http://localhost:5000/api/dj/next", {
        energy,
        vibe,
        username: currentUser?.username,
        source: "global"
      });
      if (res.data?.success && res.data.tracks?.length > 0) {
        // Add each track to the party queue
        for (const track of res.data.tracks) {
          await axios.post("http://localhost:5000/api/party/add", {
            code: partyCode,
            track: track,
            username: currentUser?.username || "Host"
          });
        }
      }
    } catch (err) {
      console.error("Party Auto-DJ fetch failed:", err);
      toast.error("Couldn't add songs to the party.");
    } finally {
      setDjLoading(false);
    }
  };

  // ── Party Session Functions ─────────────────────────────────────────────────
  const createParty = async () => {
    setPartyLoading(true);
    setPartyError("");
    try {
      const res = await axios.post("http://localhost:5000/api/party/create", {
        username: currentUser?.username
      });
      if (res.data?.success) {
        setPartyCode(res.data.code);
        setIsHost(true);
        setPartyGuests([]);
        setPartyQueue([]);
      }
    } catch {
      setPartyError("Failed to create party.");
    } finally {
      setPartyLoading(false);
    }
  };

  const joinParty = async (code = joinCode) => {
    if (!code.trim()) return;
    setPartyLoading(true);
    setPartyError("");
    try {
      const res = await axios.post("http://localhost:5000/api/party/join", {
        username: currentUser?.username,
        code: code.trim().toUpperCase()
      });
      if (res.data?.success) {
        setPartyCode(code.trim().toUpperCase());
        const session = res.data.session;
        setIsHost(session.host === currentUser?.username);
        setPartyGuests(session.guests || []);
        setPartyQueue(session.queue || []);
      }
    } catch (err) {
      setPartyError(err.response?.data?.error || "Invalid party code.");
    } finally {
      setPartyLoading(false);
      setJoinCode("");
    }
  };

  const clearInvite = () => {
    setInvite(null);
    window.history.replaceState({}, "", "/");
  };
  const partyOpen = showParty || (!!invite && systemActive);
  const closeParty = () => {
    setShowParty(false);
    if (invite) clearInvite();
  };

  const leaveParty = () => {
    if (partySyncRef.current) clearInterval(partySyncRef.current);
    setPartyCode(null);
    setIsHost(false);
    setPartyGuests([]);
    setPartyQueue([]);
    setPartyMessages([]);
    setPartyNowPlaying(null);
    setPartyError("");
  };

  const requestSong = async (trackToRequest) => {
    if (!trackToRequest || !partyCode) return;
    setRequestLoading(true);
    try {
      const res = await axios.post("http://localhost:5000/api/party/add", {
        code: partyCode,
        track: trackToRequest
      });
      // Refresh queue immediately from the server's response
      if (res.data?.success && Array.isArray(res.data.queue)) {
        setPartyQueue(res.data.queue);
      }
    } catch (err) {
      console.error("Song request failed:", err);
      setPartyError("Failed to add song.");
      setTimeout(() => setPartyError(""), 2000);
    } finally {
      setRequestLoading(false);
      setSongRequest("");
      setSearchSuggestions([]);
      setShowSuggestions(false);
    }
  };

  const handleSearchChange = (e) => {
    const val = e.target.value;
    setSongRequest(val);

    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);

    if (!val.trim()) {
      setSearchSuggestions([]);
      setShowSuggestions(false);
      return;
    }

    searchDebounceRef.current = setTimeout(async () => {
      try {
        const res = await axios.get("http://localhost:5000/api/library/search", {
          params: { q: val, username: currentUser?.username }
        });
        if (res.data?.success) {
          setSearchSuggestions(res.data.results || []);
          setShowSuggestions(true);
        }
      } catch (err) {
        console.error("Live search failed:", err);
      }
    }, 400); // 400ms debounce
  };

  const upvoteTrack = async (trackIndex) => {
    if (!partyCode) return;
    try {
      const res = await axios.post("http://localhost:5000/api/party/upvote", {
        code: partyCode,
        track_index: trackIndex,
        username: currentUser?.username || "Guest"
      });
      if (res.data?.success) {
        setPartyQueue(res.data.queue);
      }
    } catch (err) {
      console.error("Upvote failed:", err);
      toast.error("Couldn't register your vote.");
    }
  };

  const playFromPartyQueue = (track) => {
    handlePlay(track, partyQueue);
  };

  const sendChatMessage = async (e) => {
    e.preventDefault();
    if (!partyCode || !chatInput.trim()) return;
    try {
      const res = await axios.post("http://localhost:5000/api/party/chat", {
        code: partyCode,
        username: currentUser?.username || "Anonymous",
        text: chatInput.trim()
      });
      if (res.data?.success) {
        setPartyMessages(res.data.messages);
        setChatInput("");
      }
    } catch (err) {
      console.error("Failed to send chat message", err);
      toast.error("Message not sent. Try again.");
    }
  };

  // ── Tune the current mix (replaces the separate DJ page) ─────────────────────
  // Each button moves to a neighbouring mood, so the change is predictable.
  const tuneTargets = Object.fromEntries(
    Object.entries(TUNE_MAP).map(([dir, map]) => [dir, sessionMood ? map[sessionMood] ?? TUNE_FALLBACK[dir] : null])
  );
  const tuneMix = (direction) => {
    const target = tuneTargets[direction];
    if (target && target !== sessionMood) startMoodRadio(target);
  };

  // ── Listen together (party room), opened from the top bar ───────────────────
  const renderPartyPanel = () => (
    <div className="card-pad sm:p-8">
            <div className="text-center mb-8">
              <h3 className="page-title mb-1">{t("Listen together")}</h3>
              <p className="text-sm text-zinc-400">
                Sync music, queue songs, and chat with friends in real-time.
              </p>
            </div>

            {partyError && (
              <div className="mb-6 text-center text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl p-3 animate-fade-in">
                {partyError}
              </div>
            )}

            {invite && !partyCode && (
              <div className="mb-6 max-w-sm mx-auto text-center">
                <p className="text-white mb-3">You&apos;re invited to room <strong>{invite}</strong></p>
                <button onClick={() => { setShowParty(true); joinParty(invite); clearInvite(); }} disabled={partyLoading} className="btn-primary w-full py-3">Join room</button>
              </div>
            )}

            {!partyCode ? (
              /* ── No active party: Create or Join ─── */
              <div className="space-y-6 max-w-sm mx-auto">
                <button
                  onClick={createParty}
                  disabled={partyLoading}
                  className="btn-primary w-full py-3.5 text-base"
                >
                  {partyLoading ? "Creating..." : "🎤 Host a room"}
                </button>

                <div className="flex items-center gap-3">
                  <div className="flex-1 h-px bg-white/10" />
                  <span className="meta">or join</span>
                  <div className="flex-1 h-px bg-white/10" />
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="ENTER CODE"
                    maxLength={6}
                    className="flex-1 input py-3.5 text-center text-xl tracking-[0.4em] font-bold uppercase placeholder:text-zinc-700 placeholder:tracking-widest placeholder:text-sm placeholder:font-normal focus:outline-none transition-all"
                  />
                  <button
                    onClick={() => joinParty()}
                    disabled={partyLoading || !joinCode.trim()}
                    className="px-8 py-4 bg-white/10 text-white font-semibold rounded-2xl hover:bg-white/20 border border-white/5 transition-all disabled:opacity-50"
                  >
                    Join
                  </button>
                </div>

                <div className="pt-6 border-t border-white/10 text-center">
                  <p className="text-white font-semibold">Mood Match</p>
                  <p className="meta mt-1 mb-3">Not online together? You each pick a mood and get one mix between the two.</p>
                  <button type="button" onClick={startMoodMatch} className="btn-secondary px-5 py-2.5">Start a Mood Match</button>
                </div>
              </div>
            ) : (
              /* ── Active Party ─────────────────────── */
              <div className="grid grid-cols-1 md:grid-cols-12 gap-6 animate-fade-in">
                
                {/* Left Column: Player & Queue */}
                <div className="md:col-span-7 space-y-6">
                  {/* Host Auto-DJ Panel */}
                  {isHost && (
                    <div className="card p-5 relative overflow-hidden">
                       <div className="flex justify-between items-center mb-4 relative z-10">
                         <div>
                           <h4 className="text-sm font-bold text-white flex items-center gap-2">
                             <span>🤖</span> Party Auto-DJ
                           </h4>
                           <p className="meta mt-1">Adds songs that match the vibe of what's playing now.</p>
                         </div>
                       </div>
                       <button 
                         onClick={() => fetchDJTracksForParty(djEnergy, djVibe)} 
                         className="btn-primary w-full" 
                         disabled={djLoading}
                       >
                         {djLoading ? "Generating..." : "✨ Generate & Add 8 Tracks"}
                       </button>
                    </div>
                  )}

                  {/* Room Info Header */}
                  <div className="card p-5 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="eyebrow mb-1">{isHost ? 'Your Room' : 'Connected to Room'}</p>
                      <div className="flex flex-wrap items-center gap-3">
                        <p className="text-3xl sm:text-4xl font-black tracking-[0.2em] sm:tracking-[0.3em] text-white">{partyCode}</p>
                        <button 
                          onClick={() => copyWithToast(partyCode, "Room code copied")}
                          className="p-2 bg-white/5 hover:bg-white/10 rounded-lg transition-colors border border-white/10"
                          title="Copy Code" aria-label="Copy Code"
                        >
                          <svg className="w-4 h-4 text-zinc-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                        </button>
                        <button
                          onClick={() => shareOrCopy({ title: "Listen with me on EchoMood", text: `Join my room ${partyCode} on EchoMood`, url: inviteLink(partyCode) })}
                          className="btn-secondary px-3 py-2 text-xs"
                        >
                          Invite
                        </button>
                      </div>
                    </div>
                    <div className="text-right flex flex-col items-end">
                      <div className="flex -space-x-2 mb-2">
                        {partyGuests.slice(0, 5).map((g, i) => (
                          <div key={i} className="w-8 h-8 rounded-full bg-surface-3 border-2 border-zinc-950 flex items-center justify-center text-xs font-bold text-white" title={g}>
                            {g.charAt(0).toUpperCase()}
                          </div>
                        ))}
                        {partyGuests.length > 5 && (
                          <div className="w-8 h-8 rounded-full bg-surface-3 border-2 border-zinc-950 flex items-center justify-center text-[11px] font-bold text-zinc-400">
                            +{partyGuests.length - 5}
                          </div>
                        )}
                        <div className="w-8 h-8 rounded-full bg-gold-500 border-2 border-zinc-950 flex items-center justify-center text-xs font-bold text-black z-10" title={partyHost}>
                          👑
                        </div>
                      </div>
                      <p className="meta">
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 mr-1.5 animate-pulse"></span>
                        {1 + partyGuests.length} Online
                      </p>
                    </div>
                  </div>

                  {/* Now Playing (Host's Track) */}
                  {partyNowPlaying && (
                    <div className="card p-4 animate-fade-in relative overflow-hidden">
                      <div className="absolute top-0 right-0 p-3 opacity-20">
                        <svg className="w-16 h-16 text-gold-500/50 animate-spin-slow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>
                      </div>
                      <p className="text-xs font-semibold text-gold-400 mb-3 flex items-center gap-2">
                        <span className="flex items-end gap-[2px] h-3">
                          <span className="w-0.5 h-full bg-gold-400 animate-eq-1"></span>
                          <span className="w-0.5 h-3/4 bg-gold-400 animate-eq-2"></span>
                          <span className="w-0.5 h-full bg-gold-400 animate-eq-3"></span>
                          <span className="w-0.5 h-1/2 bg-gold-400 animate-eq-1"></span>
                        </span>
                        Syncing with Host
                      </p>
                      <div className="flex items-center relative z-10">
                        <img src={partyNowPlaying.cover_url || '/logo-small.png'} alt="Now playing" className="w-16 h-16 rounded-xl object-cover shadow-[0_4px_15px_rgba(0,0,0,0.5)] mr-4" />
                        <div className="flex-1 min-w-0">
                          <p className="text-lg font-bold text-white truncate drop-shadow-md">{partyNowPlaying.track_name}</p>
                          <p className="text-sm text-zinc-400 truncate">{partyNowPlaying.artist_name}</p>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Song Request with Live Search */}
                  <div className="relative">
                    <div className="flex gap-2 relative">
                      <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none">
                        <svg className="w-5 h-5 text-zinc-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                      </div>
                      <input
                        type="text"
                        value={songRequest}
                        onChange={handleSearchChange}
                        onFocus={() => songRequest.trim() && setShowSuggestions(true)}
                        onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                        placeholder="Search for a song to request..."
                        className="input py-3 pl-12 pr-4"
                      />
                      {requestLoading && (
                        <div className="absolute right-4 top-4">
                          <span className="animate-spin inline-block w-5 h-5 border-2 border-zinc-500 border-t-gold-500 rounded-full"></span>
                        </div>
                      )}
                    </div>

                    {/* Suggestions Dropdown */}
                    {showSuggestions && searchSuggestions.length > 0 && (
                      <div className="absolute z-50 top-full left-0 right-0 mt-2 p-2 bg-zinc-900/95 backdrop-blur-xl border border-white/10 rounded-2xl shadow-2xl max-h-64 overflow-y-auto">
                        {searchSuggestions.map((track, idx) => (
                          <button
                            key={`${track.id || track.track_name}-${idx}`}
                            className="w-full flex items-center p-2 rounded-xl hover:bg-white/10 transition-colors text-left group"
                            onClick={() => requestSong(track)}
                          >
                            <img src={track.cover_url || '/logo-small.png'} alt="" className="w-12 h-12 rounded-lg object-cover mr-3 shadow-md" />
                            <div className="flex-1 min-w-0">
                              <p className="text-sm text-white truncate font-medium group-hover:text-gold-400 transition-colors">{track.track_name}</p>
                              <p className="text-xs text-zinc-400 truncate">{track.artist_name}</p>
                            </div>
                            <span className="tag ml-2 text-gold-400 border-gold-500/40 opacity-0 group-hover:opacity-100 transition-opacity">
                              Add
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Party Queue */}
                  <div className="bg-black/30 border border-white/5 rounded-2xl p-4">
                    <p className="label mb-3 px-1">Shared Queue ({partyQueue.length})</p>
                    {partyQueue.length > 0 ? (
                      <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1 custom-scrollbar">
                        {partyQueue.map((track, idx) => (
                          <div
                            key={`${track.track_name}-${idx}`}
                            className="flex items-center p-2.5 bg-white/5 border border-transparent rounded-xl hover:bg-white/10 hover:border-white/10 transition-all group"
                          >
                            <img
                              src={track.cover_url || '/logo-small.png'}
                              alt="cover"
                              className="w-10 h-10 rounded-lg object-cover mr-3 shadow-sm"
                            />
                            <div
                              className="flex-1 min-w-0 cursor-pointer"
                              onClick={() => playFromPartyQueue(track)}
                            >
                              <p className="text-sm text-white truncate font-medium group-hover:text-gold-400 transition-colors">{track.track_name}</p>
                              <p className="meta truncate">{track.artist_name}</p>
                            </div>
                            <button aria-label="Upvote this song"
                              onClick={() => upvoteTrack(idx)}
                              className={`flex items-center gap-1.5 px-3 py-1.5 border rounded-full text-xs transition-all shadow-inner ${
                                track.voted_by?.includes(currentUser?.username || "Guest") 
                                  ? "bg-gold-500 border-gold-500 text-black" 
                                  : "bg-black/40 border-white/5 hover:bg-white/10 hover:border-white/20 text-zinc-400 hover:text-white"
                              }`}
                            >
                              <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M14.707 12.707a1 1 0 01-1.414 0L10 9.414l-3.293 3.293a1 1 0 01-1.414-1.414l4-4a1 1 0 011.414 0l4 4a1 1 0 010 1.414z" clipRule="evenodd" /></svg>
                              <span className="font-bold">{track.upvotes || 0}</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-center py-10">
                        <p className="text-zinc-400 text-sm font-medium">No songs requested yet.</p>
                        <p className="text-zinc-400 text-xs mt-1">Search for a song above to add it!</p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Column: Live Chat & Controls */}
                <div className="md:col-span-5 flex flex-col h-[600px] md:h-auto">
                  <div className="flex-1 flex flex-col bg-black/40 border border-white/5 rounded-2xl overflow-hidden mb-4 relative shadow-inner">
                    <div className="p-3 bg-white/5 border-b border-white/5">
                      <p className="label flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                        Live Chat
                      </p>
                    </div>
                    
                    <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar flex flex-col">
                      {partyMessages.length === 0 ? (
                        <div className="m-auto text-center">
                          <span className="text-3xl mb-2 block">💬</span>
                          <p className="text-xs text-zinc-400">Say hi to the party!</p>
                        </div>
                      ) : (
                        partyMessages.map((msg, idx) => {
                          const isMe = msg.username === currentUser?.username;
                          return (
                            <div key={idx} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                              <span className="text-[11px] text-zinc-400 mb-0.5 px-1">{msg.username}</span>
                              <div className={`px-3 py-2 rounded-2xl max-w-[85%] text-sm ${isMe ? 'bg-gold-500 text-black rounded-tr-sm' : 'bg-white/10 text-zinc-200 rounded-tl-sm'}`}>
                                {msg.text}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    <form onSubmit={sendChatMessage} className="p-3 bg-white/5 border-t border-white/5">
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={chatInput}
                          onChange={(e) => setChatInput(e.target.value)}
                          placeholder="Send a message..."
                          className="input flex-1 py-2"
                        />
                        <button aria-label="Send message"
                          type="submit"
                          disabled={!chatInput.trim()}
                          className="btn-primary w-10 h-10 px-0 py-0 shrink-0"
                        >
                          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" /></svg>
                        </button>
                      </div>
                    </form>
                  </div>

                  {/* Leave Party */}
                  <button
                    onClick={leaveParty}
                    className="btn-danger w-full py-3"
                  >
                    Leave Room
                  </button>
                </div>
              </div>
            )}
          </div>
  );

  // ── render ──────────────────────────────────────────────────────────────────
  const initial = (currentUser.username || "?").charAt(0).toUpperCase();
  const djNote = aiExplanation ? { mood: detectedMood, text: aiExplanation } : null;

  return (
    <div
      className="relative min-h-screen font-sans text-zinc-200 bg-zinc-950 overflow-x-clip"
      style={{ paddingBottom: "calc(var(--player-space, 0px) + var(--nav-space, 0px))" }}
    >
      <a href="#main" className="skip-link">Skip to content</a>
      {/* Background: solid dark with a soft glow tinted by the current mood */}
      <div
        className="fixed inset-x-0 top-0 h-[70vh] z-0 pointer-events-none transition-[background] duration-1000"
        style={{ background: getMoodBackground(detectedMood) }}
      />

      {/* PWA Install Banner */}
      {deferredPrompt && (
        <div className="fixed top-0 inset-x-0 z-50 bg-surface-2 border-b border-white/10 text-white px-4 py-3 flex items-center justify-between shadow-lg">
          <div className="flex items-center gap-3">
            <img src="/pwa-192x192.png" alt="EchoMood" className="w-8 h-8 rounded-lg shadow-lg" />
            <div className="flex flex-col">
              <span className="text-sm font-semibold text-white">Install EchoMood</span>
              <span className="meta">Add it to your home screen for the full app experience.</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={handleInstallClick} className="btn-primary px-4 py-1.5 text-xs">
              Install
            </button>
            <button onClick={() => setDeferredPrompt(null)} className="text-zinc-400 hover:text-white p-1" aria-label="Dismiss">✕</button>
          </div>
        </div>
      )}

      {!profileChecked ? (
        /* Checking whether this account has finished setup */
        <div className="relative z-10 min-h-screen flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-gold-500 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : !isDashboard ? (
        /* First run: straight into setup, no extra "initialize" step */
        <div className="relative z-10 min-h-screen flex flex-col items-center justify-center px-4 py-10">
          <h1 className="font-serif italic text-4xl text-white mb-2">Echomood</h1>
          <Suspense fallback={<p role="status">Loading...</p>}><Onboarding onComplete={handleOnboardingComplete} username={currentUser?.username} /></Suspense>
        </div>
      ) : (
        <div className="relative z-10 flex min-h-screen">
          <Sidebar
            username={currentUser.username}
            activeTab={activeTab}
            onNavigate={navigate}
            onSelectPlaylist={(playlist) => {
              navigate("library");
              window.dispatchEvent(new CustomEvent("openPlaylist", { detail: playlist }));
            }}
            onLogout={handleLogout}
          />

          <main id="main" tabIndex={-1} className="flex-1 min-w-0 px-4 sm:px-6 lg:px-10 pt-4 pb-10 focus:outline-none">
            {/* Top bar: logo on mobile, profile on all sizes */}
            <div className="flex items-center justify-between md:justify-end mb-4 md:mb-6">
              <span className="md:hidden font-serif italic text-2xl text-white">Echomood</span>
              <div className="flex items-center gap-2">
              {adminUser === currentUser.username && <button className="btn-secondary" onClick={() => navigate("admin")}>Admin</button>}
              <button
                onClick={() => setShowParty(true)}
                className="relative btn h-9 px-3 bg-white/10 text-white hover:bg-white/20 font-medium"
                title={partyCode ? `In room ${partyCode}` : "Listen together with friends"}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>
                <span className="hidden sm:inline">{partyCode ? `Room ${partyCode}` : t("Listen together")}</span>
                {partyCode && <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-zinc-950" />}
              </button>
              <button
                onClick={() => navigate("profile")}
                className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold transition-all ${
                  activeTab === "profile" ? "bg-gold-500 text-black ring-2 ring-gold-500/40" : "bg-white/10 text-white hover:bg-white/20"
                }`}
                title="Your profile"
              >
                {initial}
              </button>
              </div>
            </div>

            {sharedMix && <div className="max-w-3xl mx-auto mb-8">{sharedMix}</div>}
            {moodMatchCard && <div className="max-w-3xl mx-auto mb-8">{moodMatchCard}</div>}
            {/* Each page has its own ErrorBoundary: one breaking must not stop the music or the others */}
            {activeTab === "admin" && adminUser === currentUser.username && <ErrorBoundary compact><Suspense fallback={<p role="status">Loading...</p>}><Admin /></Suspense></ErrorBoundary>}
            {/* Panels stay mounted so each keeps its state when you switch */}
            <div className={activeTab === "home" ? "block" : "hidden"}>
              <ErrorBoundary compact><Home initialFeed={initialFeed}
                currentUser={currentUser}
                userProfile={userProfile}
                onPlayTrack={handlePlay}
                onMoodDetected={handleMoodDetected}
                onStartMoodRadio={startMoodRadio}
                radioLoadingMood={radioLoadingMood}
                currentTrack={currentTrack}
                nowMood={isEndlessSession && !sessionMoment ? sessionMood : null}
                onTuneMix={tuneMix}
                tuneTargets={tuneTargets}
                tuneLoading={!!radioLoadingMood}
              /></ErrorBoundary>
            </div>

            {visited.search && <div className={activeTab === "search" ? "block" : "hidden"}>
              <ErrorBoundary compact><Suspense fallback={<p role="status">Loading...</p>}><SearchPage
                username={currentUser.username}
                onPlayTrack={handlePlay}
                onStartMoodRadio={startMoodRadio}
                radioLoadingMood={radioLoadingMood}
                currentTrack={currentTrack}
              /></Suspense></ErrorBoundary>
            </div>}

            <div className={activeTab === "library" ? "block" : "hidden"}>
              <ErrorBoundary compact><Library enabled={!!visited.library} currentUser={currentUser} onPlayTrack={handlePlay} /></ErrorBoundary>
            </div>

            {visited.journal && <div className={activeTab === "journal" ? "block" : "hidden"}>
              <ErrorBoundary compact><Suspense fallback={<p role="status">Loading...</p>}><Journal
                username={currentUser.username}
                onPlayTrack={handlePlay}
                onStartMoodRadio={startMoodRadio}
                radioLoadingMood={radioLoadingMood}
              /></Suspense></ErrorBoundary>
            </div>}

            {visited.community && <div className={activeTab === "community" ? "block" : "hidden"}>
              <ErrorBoundary compact><Suspense fallback={<p role="status">Loading...</p>}><Community username={currentUser.username} onPlayTrack={handlePlay} onMoodMatch={startMoodMatch} /></Suspense></ErrorBoundary>
            </div>}

            {visited.profile && <div className={activeTab === "profile" ? "block" : "hidden"}>
              <ErrorBoundary compact><Suspense fallback={<p role="status">Loading...</p>}><Profile username={currentUser.username} userProfile={userProfile} onProfileUpdate={(p) => { setInitialFeed(null); setUserProfile({...p, is_public: userProfile?.is_public}); }} onLogout={handleLogout} onOpenCommunity={() => navigate("community")} /></Suspense></ErrorBoundary>
            </div>}
          </main>
        </div>
      )}

      {/* Mobile bottom navigation */}
      {isDashboard && profileChecked && (
        <nav className="fixed bottom-0 left-0 right-0 z-40 md:hidden bg-black border-t border-white/[0.06] h-16 flex justify-around items-center px-1">
          {NAV_ITEMS.map(({ id, label, short, icon }) => (
            <button
              key={id}
              aria-current={activeTab === id ? "page" : undefined}
              onClick={() => navigate(id)}
              className={`flex flex-col items-center justify-center flex-1 h-full gap-0.5 transition-colors ${
                activeTab === id ? "text-gold-500" : "text-zinc-400 hover:text-white"
              }`}
            >
              {icon}
              <span className="text-[11px]">{t(short || label)}</span>
            </button>
          ))}
        </nav>
      )}

      {partyOpen && (
        <div className="fixed inset-0 z-[70] flex items-start sm:items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-6 overflow-y-auto" onClick={closeParty}>
          <div className="relative w-full max-w-4xl my-auto" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={closeParty}
              className="absolute -top-1 right-1 sm:top-3 sm:right-3 z-10 w-9 h-9 rounded-full bg-white/10 text-white hover:bg-white/20"
              aria-label="Close"
            >
              ✕
            </button>
            {renderPartyPanel()}
          </div>
        </div>
      )}

      <Toaster />
      <ConnectionStatus />

      <GlobalPlayer
        queue={queue}
        currentTrackIndex={currentTrackIndex}
        playNext={playNext}
        playPrevious={playPrevious}
        username={currentUser?.username}
        isShuffle={isShuffle}
        setIsShuffle={setIsShuffle}
        repeatMode={repeatMode}
        setRepeatMode={setRepeatMode}
        playTrackAtIndex={playTrackAtIndex}
        moveUpcoming={moveUpcoming}
        removeFromQueue={removeFromQueue}
        isEndlessSession={isEndlessSession}
        isGuest={!!partyCode && !isHost}
        djNote={djNote}
        onDismissDjNote={() => setAiExplanation(null)}
      />
    </div>
  );
}
