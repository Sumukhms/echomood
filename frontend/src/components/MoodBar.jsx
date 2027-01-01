import { useEffect, useRef, useState } from "react";
import axios from "axios";
import Webcam from "react-webcam";
import SupportCard from "./SupportCard";

const MAX_RECORD_MS = 8000;

// What happens to a recording or photo, shown once before the first use of each
const NOTICES = {
  voice: {
    title: "Use your voice?",
    points: [
      "EchoMood records up to 8 seconds after you tap the mic.",
      "The recording goes to our server, then to Google to turn it into text.",
      "We delete our copy straight away. Only the mood is saved, in your Journal.",
      "It understands mood words in English, Hindi, Kannada, Tamil, Telugu, Malayalam and Punjabi.",
    ],
    accept: "Turn on the mic",
  },
  camera: {
    title: "Use your camera?",
    points: [
      "Nothing is taken until you press the button.",
      "One photo goes to our server, which reads your expression itself.",
      "The photo is never saved. Only the mood is saved, in your Journal.",
      "It's a guess, and it can be wrong.",
    ],
    accept: "Turn on the camera",
  },
};
const SPEECH = ["English", "Hindi", "Kannada", "Tamil", "Telugu", "Malayalam", "Punjabi"];
const noticeKey = (kind) => `echomood_notice_${kind}`;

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
  const [cameraReady, setCameraReady] = useState(false);
  const [notice, setNotice] = useState(null); // "voice" | "camera" while explaining it
  const [support, setSupport] = useState("");
  const [speech, setSpeech] = useState(() => localStorage.getItem("echomood_speech") || "English");
  const speechRef = useRef(speech); // read when the recording ends, so it can change while speaking
  const chooseSpeech = (language) => {
    speechRef.current = language;
    setSpeech(language);
    localStorage.setItem("echomood_speech", language);
  };

  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const stopTimerRef = useRef(null);
  const webcamRef = useRef(null);

  const languages = userProfile?.languages?.length ? userProfile.languages : ["Hindi"];

  const finish = (data, source) => {
    if (data?.support) {
      setStatus("");
      setText("");
      setSupport(data.message);
      return;
    }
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
    onResult?.(mood, tracks, data.explanation, { source, felt: data.felt !== false });
  };

  const fail = (err) => {
    console.error("Mood analysis failed", err);
    setStatus(err.response?.data?.message || "The AI DJ is unreachable right now. Pick a mood below, or try again in a moment.");
  };

  // ── Text ────────────────────────────────────────────────────────────────
  const submitText = async (e, requestText = text) => {
    e?.preventDefault();
    const clean = requestText.trim();
    if (!clean || busy) return;
    setBusy(true);
    setSupport("");
    setStatus("Reading your mood…");
    try {
      const res = await axios.post("http://localhost:5000/api/listening/dj", {
        text: clean, context: conversation?.context, avoid: conversation?.urls,
      });
      setConversation({ request: clean, context: res.data.context, urls: [...res.data.tracks.map(t => t.file_url), ...(conversation?.urls || [])].slice(0, 80) });
      finish(res.data, "text");
    } catch (err) {
      if (err.response?.data?.support) finish(err.response.data);
      else if (err.response?.data?.message) setStatus(err.response.data.message);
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

  const toggleRecording = () => {
    if (isRecording) stopRecording();
    else if (localStorage.getItem(noticeKey("voice"))) startRecording();
    else setNotice("voice");
  };

  const startRecording = async () => {
    setSupport("");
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
        form.append("speech", speechRef.current);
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

  // ── Camera: opens a preview; the photo is only taken when the button is pressed ──
  const captureFace = async () => {
    const shot = webcamRef.current?.getScreenshot();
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

  // Stop the mic if the component unmounts mid-recording
  useEffect(() => () => {
    clearTimeout(stopTimerRef.current);
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") rec.stream.getTracks().forEach((t) => t.stop());
  }, []);

  const openCamera = () => {
    setSupport("");
    setCameraReady(false);
    setCameraOn(true);
    setStatus("Look at the camera, then press Take photo.");
  };

  const toggleCamera = () => {
    if (cameraOn) {
      setCameraOn(false);
      setStatus("");
    } else if (localStorage.getItem(noticeKey("camera"))) openCamera();
    else setNotice("camera");
  };

  const acceptNotice = () => {
    localStorage.setItem(noticeKey(notice), "1");
    setNotice(null);
    if (notice === "voice") startRecording();
    else openCamera();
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
          className="flex-1 min-w-0 bg-transparent py-2 text-sm sm:text-base text-white placeholder:text-zinc-400 focus:outline-none"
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
              disabled={busy || cameraOn || !!notice}
              className={`${iconBtn} ${isRecording ? "bg-red-500 text-white animate-pulse" : "bg-white/10 text-white hover:bg-white/20"}`}
              title={isRecording ? "Stop and play" : "Tell the DJ with your voice"} aria-label={isRecording ? "Stop and play" : "Tell the DJ with your voice"}
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5" /></svg>
            </button>
            <button
              type="button"
              onClick={toggleCamera}
              disabled={busy || isRecording || !!notice}
              className={`${iconBtn} ${cameraOn ? "bg-gold-500 text-black" : "bg-white/10 text-white hover:bg-white/20"}`}
              title={cameraOn ? "Cancel" : "Let the DJ read your expression"} aria-label={cameraOn ? "Cancel" : "Let the DJ read your expression"}
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></svg>
            </button>
          </>
        )}
      </form>

      <div className="dj-prompts" aria-label="DJ requests">
        {(conversation ? ["Make this happier", "Slow it down", "New artists", "More familiar", "Different artists"]
          : ["20 min focus", "Calm, different artists", "Happy, fresh picks"]).map(prompt =>
          <button key={prompt} type="button" disabled={busy || isRecording}
            onClick={() => submitText(null, prompt)}>{prompt}</button>
        )}
      </div>
      {conversation && (
        <div className="mt-3 flex flex-wrap gap-2 items-center text-xs text-zinc-300">
          <span className="truncate max-w-full">“{conversation.request}” · {[...conversation.context.languages, conversation.context.mood].join(" · ")}</span>
          {conversation.context.minutes > 0 && <span>{conversation.context.minutes} min</span>}
          {conversation.context.unique && <span>One per artist</span>}
          {conversation.context.mode && <span>{conversation.context.mode}</span>}
          <button className="text-gold-400" onClick={() => { setConversation(null); setStatus(""); }}>Start over</button>
        </div>
      )}
      {notice && (
        <div role="group" aria-labelledby="notice-title" className="card mt-3 p-4 sm:p-5 text-sm animate-fade-in">
          <h2 id="notice-title" className="font-semibold text-white">{NOTICES[notice].title}</h2>
          <ul className="mt-2 space-y-1 list-disc pl-5 text-zinc-300">
            {NOTICES[notice].points.map((point) => <li key={point}>{point}</li>)}
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" autoFocus onClick={acceptNotice} className="btn-primary px-4 py-2">{NOTICES[notice].accept}</button>
            <button type="button" onClick={() => { setNotice(null); setStatus("No problem. Type how you feel, or pick a mood below."); }} className="btn-secondary px-4 py-2">Not now</button>
          </div>
        </div>
      )}
      {isRecording && (
        <div role="group" aria-label="Language you're speaking" className="mt-3 flex flex-wrap items-center gap-2 text-xs text-zinc-300">
          I&apos;m speaking
          {SPEECH.filter((l) => l === "English" || l === speech || languages.includes(l)).map((l) => (
            <button key={l} type="button" aria-pressed={speech === l} onClick={() => chooseSpeech(l)}
              className={`chip px-3 py-1 text-xs ${speech === l ? "chip-active" : ""}`}>{l}</button>
          ))}
        </div>
      )}
      {support && <SupportCard message={support} note="EchoMood doesn't save what you wrote or said." onClose={() => setSupport("")} />}
      {cameraOn && (
        <div className="relative mt-3 w-full max-w-sm mx-auto overflow-hidden rounded-2xl border border-gold-500/30 bg-black animate-fade-in">
          <Webcam
            ref={webcamRef}
            audio={false}
            mirrored
            screenshotFormat="image/jpeg"
            videoConstraints={{ facingMode: "user" }}
            onUserMedia={() => setCameraReady(true)}
            onUserMediaError={() => {
              setCameraOn(false);
              setStatus("Allow camera access to use this.");
            }}
            className="w-full aspect-video object-cover"
          />
          <button type="button" onClick={captureFace} disabled={!cameraReady}
            className="btn-primary absolute bottom-3 left-1/2 -translate-x-1/2 px-5 py-2 shadow-lg">
            Take photo
          </button>
        </div>
      )}

      {(status || busy) && (
        <p role="status" className={`mt-2 px-4 text-xs ${isRecording ? "text-red-400" : "text-zinc-400"} flex items-center gap-2`}>
          {busy && <span className="w-3 h-3 border-2 border-gold-500 border-t-transparent rounded-full animate-spin" />}
          {status}
        </p>
      )}
    </div>
  );
}
