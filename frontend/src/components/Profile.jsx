import { useState, useEffect } from 'react';
import axios from 'axios';
import { djVoiceOn, setDjVoice } from '../usage';

import { readSession, saveSession } from "../api";
import { toast } from "../toast";
import { Legal } from "./GuestHome";
import UiLanguage from "./UiLanguage";
import { t } from "../i18n";
import { SharingControl } from "./Admin";
import { LANGUAGES } from "./languages";

function RecoveryCodeSettings() {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const generateCode = async (event) => {
    event.preventDefault();
    setPending(true);
    setCode("");
    setError("");
    try {
      const { data } = await axios.post("http://localhost:5000/api/auth/recovery_code", { password });
      setCode(data.recovery_code);
      setPassword("");
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Could not generate a recovery code.");
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="card-pad space-y-3">
      <h2 className="section-title">Password recovery</h2>
      <p className="text-sm text-zinc-400">Generating a recovery code replaces any previous code. Each code can be used once.</p>
      {code ? (
        <div className="space-y-3">
          <p className="text-sm text-zinc-300">Copy this code somewhere safe before closing it.</p>
          <code className="block select-all break-all rounded-lg bg-zinc-950 p-3 font-mono text-sm text-gold-300">{code}</code>
          <button type="button" onClick={() => setCode("")} className="btn-secondary px-4 py-2">Done</button>
        </div>
      ) : (
        <form onSubmit={generateCode} className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 label">
            Current password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              className="input mt-1"
            />
          </label>
          <button disabled={pending} className="btn-secondary">
            {pending ? "Generating…" : "Generate recovery code"}
          </button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </section>
  );
}

function YourData({ username, onDeleted }) {
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const signOutOthers = async () => {
    setBusy("others");
    try {
      const { data } = await axios.post("http://localhost:5000/api/auth/sign_out_others", { remember: !!readSession()?.refresh });
      saveSession({ username, token: data.token, ...(data.refresh && { refresh: data.refresh }) });
      toast.success("Signed out everywhere else");
    } catch (err) {
      toast.error(err.response?.data?.message || "Couldn't sign out the other devices. Try again.");
    } finally {
      setBusy("");
    }
  };

  const download = async () => {
    setBusy("download");
    try {
      const { data } = await axios.get("http://localhost:5000/api/account/export", { responseType: "blob" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(data);
      link.download = "echomood-data.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    } catch {
      toast.error("Couldn't prepare your data. Try again in a moment.");
    } finally {
      setBusy("");
    }
  };

  const remove = async (event) => {
    event.preventDefault();
    setBusy("delete");
    setError("");
    try {
      await axios.post("http://localhost:5000/api/account/delete", { password });
      Object.keys(localStorage).filter((key) => key.startsWith("echomood_") && key.endsWith("_" + username))
        .forEach((key) => localStorage.removeItem(key));
      toast.success("Your account and data are deleted.");
      onDeleted();
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't delete the account. Try again.");
      setBusy("");
    }
  };

  return (
    <section className="card-pad space-y-5">
      <h2 className="section-title">Your account and data</h2>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-300 max-w-md">Lost a phone, or used a shared computer?</p>
        <button type="button" className="btn-secondary" disabled={!!busy} onClick={signOutOthers}>{busy === "others" ? "Signing out…" : "Sign out other devices"}</button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-300 max-w-md">Get a file with your moods, likes, playlists and listening. Uploaded audio itself isn&apos;t included.</p>
        <button type="button" className="btn-secondary" disabled={!!busy} onClick={download}>{busy === "download" ? "Preparing…" : "Download my data"}</button>
      </div>
      {!asking ? (
        <button type="button" className="text-sm text-red-400 underline" onClick={() => setAsking(true)}>Delete my account</button>
      ) : (
        <form onSubmit={remove} className="rounded-xl border border-red-400/30 p-4 space-y-3">
          <p className="text-sm text-white">This deletes your account, moods, likes, playlists, uploads and shared links right away. <strong>It can&apos;t be undone.</strong></p>
          <label className="label block">Your password
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="input mt-1" />
          </label>
          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="btn-danger px-4 py-2" disabled={!!busy}>{busy === "delete" ? "Deleting…" : "Delete everything"}</button>
            <button type="button" className="btn-secondary px-4 py-2" onClick={() => { setAsking(false); setPassword(""); setError(""); }}>Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}

export default function Profile({ username, userProfile, onProfileUpdate, onLogout, onOpenCommunity }) {
  const [selectedLanguages, setSelectedLanguages] = useState(userProfile?.languages || []);
  const [isPublic, setIsPublic] = useState(userProfile?.is_public || false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [djVoice, setDjVoiceState] = useState(() => djVoiceOn(username));

  // Speech synthesis states
  const [voices, setVoices] = useState([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState(() => {
    return localStorage.getItem(`echomood_voice_${username}`) || '';
  });
  const [pitch, setPitch] = useState(() => {
    return parseFloat(localStorage.getItem(`echomood_pitch_${username}`) || '1.0');
  });
  const [rate, setRate] = useState(() => {
    return parseFloat(localStorage.getItem(`echomood_rate_${username}`) || '1.0');
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;

    const loadVoices = () => {
      const allVoices = window.speechSynthesis.getVoices();
      setVoices(allVoices);
    };

    loadVoices();
    if (window.speechSynthesis.onvoiceschanged !== undefined) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }, []);

  const toggleSelection = (item, list, setList) => {
    if (list.includes(item)) {
      setList(list.filter(i => i !== item));
    } else {
      setList([...list, item]);
    }
  };

  const handleSave = async () => {
    if (selectedLanguages.length === 0) {
      setSaveMessage("Please select at least one language!");
      return;
    }
    
    setIsSaving(true);
    setSaveMessage('');
    try {
      const preferences = { languages: selectedLanguages };
      await axios.post("http://localhost:5000/api/profile", {
        username,
        preferences,
        is_public: isPublic
      });
      onProfileUpdate({...preferences, is_public: isPublic});
      setSaveMessage("Profile saved successfully!");
      setTimeout(() => setSaveMessage(''), 3000);
    } catch {
      setSaveMessage("Failed to save preferences.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="w-full max-w-3xl mx-auto pb-10 animate-fade-in space-y-6">
      <div><h1 className="page-title">{t("Profile")}</h1>
      <p className="page-subtitle">Signed in as <span className="text-white font-medium">{username}</span>. Your moods are in the Mood Journal.</p></div>

      <div className="card-pad flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="section-title">{t("Menu language")}</h2><p className="meta mt-1">Main buttons and menus. Some text is still in English.</p></div>
        <UiLanguage />
      </div>

      {/* Languages Section */}
      <div className="card-pad">
        <h2 className="section-title">Song languages</h2><p className="meta mt-1 mb-4">Music recommendations favour these languages.</p>
        <div className="flex flex-wrap gap-2">
          {LANGUAGES.map(lang => (
            <button
              key={lang}
              onClick={() => toggleSelection(lang, selectedLanguages, setSelectedLanguages)}
              className={`chip ${selectedLanguages.includes(lang) ? 'chip-active' : ''}`}
            >
              {lang}
            </button>
          ))}
        </div>
      </div>

      <SharingControl />
      {/* Privacy Section */}
      <div className="card-pad">
        <h2 className="section-title mb-4">Privacy &amp; community</h2>
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-white font-medium mb-1">Make my profile public</p>
            <p className="text-xs text-zinc-400">Allow other users in Community to see your liked songs and playlists.</p>
            {onOpenCommunity && (
              <button onClick={onOpenCommunity} className="mt-2 text-xs font-medium text-gold-400 hover:text-gold-300">
                Open Community →
              </button>
            )}
          </div>
          <button
            role="switch"
            aria-checked={isPublic}
            aria-label="Make my profile public"
            onClick={() => setIsPublic(!isPublic)}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${isPublic ? 'bg-gold-500' : 'bg-zinc-700'}`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${isPublic ? 'translate-x-6' : 'translate-x-1'}`}
            />
          </button>
        </div>
      </div>

      {/* AI DJ Voice Settings Section */}
      <div className="card-pad">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div><h2 className="section-title">AI DJ voice</h2><p className="meta mt-1">Speaks a short note when a new mix starts. The note always shows as text.</p></div>
          <button
            role="switch"
            aria-checked={djVoice}
            aria-label="AI DJ speaks aloud"
            onClick={() => { setDjVoice(username, !djVoice); setDjVoiceState(!djVoice); }}
            className={`relative inline-flex shrink-0 h-6 w-11 items-center rounded-full transition-colors ${djVoice ? 'bg-gold-500' : 'bg-zinc-700'}`}
          >
            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${djVoice ? 'translate-x-6' : 'translate-x-1'}`} />
          </button>
        </div>
        {djVoice && <div className="space-y-6">
          <div>
            <label className="label block mb-2">Voice</label>
            <select
              value={selectedVoiceUri}
              onChange={(e) => {
                setSelectedVoiceUri(e.target.value);
                localStorage.setItem(`echomood_voice_${username}`, e.target.value);
              }}
              className="input"
            >
              <option value="">System Default Voice</option>
              {voices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <div className="flex justify-between text-sm mb-2">
                <span className="text-white font-medium">Pitch</span>
                <span className="text-gold-400 font-mono">{pitch.toFixed(1)}x</span>
              </div>
              <input
                type="range"
                min="0.5"
                max="1.5"
                step="0.1"
                value={pitch}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setPitch(val);
                  localStorage.setItem(`echomood_pitch_${username}`, val.toString());
                }}
                className="w-full accent-gold-500 bg-zinc-800"
              />
            </div>

            <div>
              <div className="flex justify-between text-sm mb-2">
                <span className="text-white font-medium">Speed</span>
                <span className="text-gold-400 font-mono">{rate.toFixed(1)}x</span>
              </div>
              <input
                type="range"
                min="0.5"
                max="1.5"
                step="0.1"
                value={rate}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setRate(val);
                  localStorage.setItem(`echomood_rate_${username}`, val.toString());
                }}
                className="w-full accent-gold-500 bg-zinc-800"
              />
            </div>
          </div>

          <button
            onClick={() => {
              if ("speechSynthesis" in window) {
                window.speechSynthesis.cancel();
                const utterance = new SpeechSynthesisUtterance(`Hello ${username}! This is a test of your customized AI DJ voice. How does it sound?`);
                const voice = voices.find(v => v.voiceURI === selectedVoiceUri);
                if (voice) utterance.voice = voice;
                utterance.pitch = pitch;
                utterance.rate = rate;
                window.speechSynthesis.speak(utterance);
              }
            }}
            className="btn-secondary"
          >
            🔊 Test voice
          </button>
        </div>}
      </div>

      {saveMessage && (
        <div className="mb-4 text-sm text-center text-gold-400">{saveMessage}</div>
      )}

      <button 
        onClick={handleSave}
        disabled={isSaving}
        className="btn-primary w-full py-3"
      >
        {isSaving ? "Saving…" : "Save changes"}
      </button>

      <RecoveryCodeSettings />
      <YourData username={username} onDeleted={onLogout} />

      <button
        onClick={onLogout}
        className="btn-danger w-full py-3 md:hidden"
      >
        {t("Log out")}
      </button>
      <Legal />
    </div>
  );
}
