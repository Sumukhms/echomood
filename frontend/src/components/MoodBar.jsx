import { useEffect, useRef, useState } from "react";
import axios from "axios";
import Webcam from "react-webcam";

const MAX_RECORD_MS = 8000;
const CAMERA_COUNTDOWN = 3;

function dataUrlToBlob(dataUrl) {
  const [header, base64] = dataUrl.split(",");
  const mime = header.match(/:(.*?);/)?.[1] || "image/jpeg";
  const bytes = atob(base64);
  const arr = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) arr[i] = bytes.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

/**
 * Inline AI DJ: one action (Enter, mic tap, camera tap) detects the mood and
 * hands the result straight back so playback can start immediately.
 */
export default function MoodBar({ userProfile, username, onResult }) {
  const [text, setText] = useState("");
  const [conversation, setConversation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [countdown, setCountdown] = useState(null);

  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const stopTimerRef = useRef(null);
  const webcamRef = useRef(null);

  const languages = userProfile?.languages?.length ? userProfile.languages : ["Hindi"];

  const finish = (data, source) => {
    const mood = data?.detected_mood;
    const tracks = data?.tracks || [];
    if (!mood || mood === "CONTENT BLOCKED") {
      setStatus(data?.message || "Couldn't read that one. Pick a mood below, or try describing it differently.");
      return;
    }
    if (tracks.length === 0) {
      setStatus(`Sounds ${mood}, but no songs came back. Try again in a moment.`);
      return;
    }
    setStatus("");
    setText("");
    onResult?.(mood, tracks, data.explanation, source);
  };

  const fail = (err) => {
    console.error("Mood analysis failed", err);
    setStatus(err.response?.data?.message || "The AI DJ is unreachable right now. Pick a mood below, or try again in a moment.");
  };

  // ── Text ────────────────────────────────────────────────────────────────
  const submitText = async (e) => {
    e?.preventDefault();
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true);
    setStatus("Reading your mood…");
    try {
      const res = await axios.post("http://localhost:5000/api/listening/dj", {
        text: clean, context: conversation?.context, avoid: conversation?.urls,
      });
      setConversation({ request: clean, context: res.data.context, urls: res.data.tracks.map(t => t.file_url) });
      finish(res.data, "text");
    } catch (err) {
      if (err.response?.data?.message) setStatus(err.response.data.message);
      else fail(err);
    } finally {
      setBusy(false);
    }
  };

  // ── Voice: tap to start, tap again (or wait 8s) to send ────────────────
  const stopRecording = () => {
    clearTimeout(stopTimerRef.current);
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      rec.stop();
      rec.stream.getTracks().forEach((t) => t.stop());
    }
    setIsRecording(false);
  };

  const toggleRecording = async () => {
    if (isRecording) {
      stopRecording();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      recorderRef.current = rec;
      chunksRef.current = [];
      rec.ondataavailable = (ev) => { if (ev.data.size > 0) chunksRef.current.push(ev.data); };
      rec.onstop = async () => {
        setBusy(true);
        setStatus("Listening to your voice…");
        const form = new FormData();
        form.append("audio", new Blob(chunksRef.current, { type: "audio/webm" }), "recording.webm");
        form.append("languages", languages.join(","));
        if (username) form.append("username", username);
        try {
          const res = await axios.post("http://localhost:5000/api/analyze/voice", form, {
            headers: { "Content-Type": "multipart/form-data" }, timeout: 0, // analysis/upload can take longer than the default
          });
          finish(res.data, "voice");
        } catch (err) {
          fail(err);
        } finally {
          setBusy(false);
        }
      };
      rec.start();
      setIsRecording(true);
      setStatus("Listening… say how you feel, tap the mic when done.");
      stopTimerRef.current = setTimeout(stopRecording, MAX_RECORD_MS);
    } catch (err) {
      console.error("Mic access denied", err);
      setStatus("Allow microphone access to use voice.");
    }
  };

  // ── Camera: opens, counts down, captures automatically ────────────────
  const captureFace = async () => {
    const shot = webcamRef.current?.getScreenshot();
    setCountdown(null);
    if (!shot) {
      setStatus("Camera wasn't ready. Tap the camera to try again.");
      setCameraOn(false);
      return;
    }
    setCameraOn(false);
    setBusy(true);
    setStatus("Reading your expression…");
    const form = new FormData();
    form.append("image", dataUrlToBlob(shot), "face-scan.jpg");
    form.append("languages", languages.join(","));
    if (username) form.append("username", username);
    try {
      const res = await axios.post("http://localhost:5000/api/analyze/face", form, {
        headers: { "Content-Type": "multipart/form-data" }, timeout: 0, // analysis/upload can take longer than the default
      });
      finish(res.data, "camera");
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (countdown === null) return;
    // Tick down once a second; on the last tick, take the picture
    const t = setTimeout(() => {
      if (countdown <= 1) captureFace();
      else setCountdown((c) => c - 1);
    }, 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdown]);

  // Stop the mic if the component unmounts mid-recording
  useEffect(() => () => {
    clearTimeout(stopTimerRef.current);
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") rec.stream.getTracks().forEach((t) => t.stop());
  }, []);

  const toggleCamera = () => {
    if (cameraOn) {
      setCameraOn(false);
      setCountdown(null);
      setStatus("");
    } else {
      setCameraOn(true);
      setStatus("Look at the camera…");
    }
  };

  const iconBtn = "w-10 h-10 sm:w-11 sm:h-11 shrink-0 flex items-center justify-center rounded-full transition-all disabled:opacity-40";

  return (
    <div className="w-full">
      <form
        onSubmit={submitText}
        className="flex items-center gap-1.5 sm:gap-2 p-1.5 pl-4 sm:pl-5 rounded-full bg-white/[0.07] border border-white/10 focus-within:border-gold-500/60 focus-within:bg-white/10 transition-colors"
      >
        <span className="text-lg shrink-0" aria-hidden>✨</span>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={busy || isRecording}
          aria-label="Ask your DJ"
          placeholder={conversation ? "Try “make it happier” or “switch to Tamil”" : "Play Kannada songs for a late-night drive"}
          className="flex-1 min-w-0 bg-transparent py-2 text-sm sm:text-base text-white placeholder:text-zinc-500 focus:outline-none"
        />
        {text.trim() ? (
          <button type="submit" disabled={busy} className={`${iconBtn} bg-gold-500 text-black hover:bg-gold-400`} title="Play my mood">
            {busy ? <span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" /> : "▶"}
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={toggleRecording}
              disabled={busy || cameraOn}
              className={`${iconBtn} ${isRecording ? "bg-red-500 text-white animate-pulse" : "bg-white/10 text-white hover:bg-white/20"}`}
              title={isRecording ? "Stop and play" : "Tell the DJ with your voice"} aria-label={isRecording ? "Stop and play" : "Tell the DJ with your voice"}
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5" /></svg>
            </button>
            <button
              type="button"
              onClick={toggleCamera}
              disabled={busy || isRecording}
              className={`${iconBtn} ${cameraOn ? "bg-gold-500 text-black" : "bg-white/10 text-white hover:bg-white/20"}`}
              title={cameraOn ? "Cancel" : "Let the DJ read your expression"} aria-label={cameraOn ? "Cancel" : "Let the DJ read your expression"}
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></svg>
            </button>
          </>
        )}
      </form>

      {conversation && (
        <div className="mt-3 flex flex-wrap gap-2 items-center text-xs text-zinc-300">
          <span className="truncate max-w-full">“{conversation.request}” · {[...conversation.context.languages, conversation.context.mood].join(" · ")}</span>
          <button className="text-gold-400" onClick={() => { setConversation(null); setStatus(""); }}>Start over</button>
        </div>
      )}
      {cameraOn && (
        <div className="relative mt-3 w-full max-w-sm mx-auto overflow-hidden rounded-2xl border border-gold-500/30 bg-black animate-fade-in">
          <Webcam
            ref={webcamRef}
            audio={false}
            mirrored
            screenshotFormat="image/jpeg"
            videoConstraints={{ facingMode: "user" }}
            onUserMedia={() => setCountdown(CAMERA_COUNTDOWN)}
            onUserMediaError={() => {
              setCameraOn(false);
              setStatus("Allow camera access to use this.");
            }}
            className="w-full aspect-video object-cover"
          />
          {countdown !== null && countdown > 0 && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/20">
              <span className="text-6xl font-black text-white drop-shadow-lg">{countdown}</span>
            </div>
          )}
        </div>
      )}

      {(status || busy) && (
        <p className={`mt-2 px-4 text-xs ${isRecording ? "text-red-400" : "text-zinc-400"} flex items-center gap-2`}>
          {busy && <span className="w-3 h-3 border-2 border-gold-500 border-t-transparent rounded-full animate-spin" />}
          {status}
        </p>
      )}
    </div>
  );
}
