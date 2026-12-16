import { useState, useEffect } from 'react';
import axios from 'axios';

const LANGUAGES = [
  'Hindi', 'English', 'Kannada', 'Tamil', 'Telugu', 'Malayalam', 'Punjabi', 
  'Spanish', 'French', 'Japanese', 'Korean', 'German', 'Italian',
  'Arabic', 'Portuguese', 'Bengali', 'Marathi', 'Gujarati', 'Urdu'
];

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
    <section className="mb-4 space-y-3 rounded-xl border border-white/10 p-5">
      <h2 className="font-semibold text-white">Password recovery</h2>
      <p className="text-sm text-zinc-400">Generating a recovery code replaces any previous code. Each code can be used once.</p>
      {code ? (
        <div className="space-y-3">
          <p className="text-sm text-zinc-300">Copy this code somewhere safe before closing it.</p>
          <code className="block select-all break-all rounded-lg bg-zinc-950 p-3 text-gold-400">{code}</code>
          <button type="button" onClick={() => setCode("")} className="text-sm text-gold-400">Done</button>
        </div>
      ) : (
        <form onSubmit={generateCode} className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm text-zinc-300">
            Current password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              className="block rounded-lg border border-white/10 bg-zinc-950 p-2 text-white"
            />
          </label>
          <button disabled={pending} className="rounded-lg border border-gold-500/30 p-2 text-sm text-gold-400 disabled:opacity-70">
            {pending ? "Generating…" : "Generate recovery code"}
          </button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </section>
  );
}

export default function Profile({ username, userProfile, onProfileUpdate, onLogout, onOpenCommunity }) {
  const [selectedLanguages, setSelectedLanguages] = useState(userProfile?.languages || []);
  const [isPublic, setIsPublic] = useState(userProfile?.is_public || false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');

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
    <div className="flex flex-col items-center justify-start w-full max-w-3xl p-10 mx-auto border backdrop-blur-xl bg-white/5 border-white/10 rounded-3xl animate-fade-in mt-4">
      <h2 className="text-3xl font-serif text-white mb-2">Your Profile</h2>
      <p className="text-zinc-400 font-light mb-8 text-sm">Account: <span className="text-gold-400 font-medium">{username}</span></p>
      <p className="w-full -mt-4 mb-8 text-xs text-zinc-500 text-left">Your moods, check-in streak and favourite songs per mood are in the Mood Journal.</p>

      {/* Languages Section */}
      <div className="w-full mb-10 text-left">
        <h3 className="text-gold-500 uppercase tracking-widest text-xs font-semibold mb-4">Edit Languages</h3>
        <div className="flex flex-wrap gap-3">
          {LANGUAGES.map(lang => (
            <button
              key={lang}
              onClick={() => toggleSelection(lang, selectedLanguages, setSelectedLanguages)}
              className={`px-5 py-2 rounded-full text-sm transition-all duration-300 border ${
                selectedLanguages.includes(lang) 
                  ? 'bg-gold-500 border-gold-500 text-black shadow-[0_0_15px_rgba(212,175,55,0.4)]' 
                  : 'bg-transparent border-white/20 text-zinc-300 hover:border-white/50'
              }`}
            >
              {lang}
            </button>
          ))}
        </div>
      </div>

      {/* Privacy Section */}
      <div className="w-full mb-12 text-left">
        <h3 className="text-gold-500 uppercase tracking-widest text-xs font-semibold mb-4">Privacy & Community</h3>
        <div className="flex items-center justify-between p-4 border rounded-xl border-white/10 bg-black/20">
          <div>
            <p className="text-white font-medium mb-1">Make My Profile Public</p>
            <p className="text-xs text-zinc-400">Allow other users in Community to see your Liked Songs and Custom Playlists, and blend with you.</p>
            {onOpenCommunity && (
              <button onClick={onOpenCommunity} className="mt-2 text-xs text-gold-400 hover:text-gold-300 underline underline-offset-2">
                Open Community →
              </button>
            )}
          </div>
          <button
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
      <div className="w-full mb-12 text-left">
        <h3 className="text-gold-500 uppercase tracking-widest text-xs font-semibold mb-4">AI DJ Voice Settings</h3>
        <div className="p-6 border rounded-2xl border-white/10 bg-black/20 space-y-6">
          <div>
            <label className="block text-sm text-white font-medium mb-2">Select DJ Voice Accent</label>
            <select
              value={selectedVoiceUri}
              onChange={(e) => {
                setSelectedVoiceUri(e.target.value);
                localStorage.setItem(`echomood_voice_${username}`, e.target.value);
              }}
              className="w-full bg-zinc-900 border border-white/10 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-gold-500/50"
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
                <span className="text-white font-medium">Voice Pitch</span>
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
                <span className="text-white font-medium">Voice Speed</span>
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
            className="px-4 py-2 border border-gold-500/20 text-gold-400 text-xs uppercase tracking-widest font-semibold rounded-full hover:bg-gold-500/10 transition-colors w-fit flex items-center gap-2"
          >
            🔊 Test Voice Accent
          </button>
        </div>
      </div>

      {saveMessage && (
        <div className="mb-4 text-sm text-center text-gold-400">{saveMessage}</div>
      )}

      <button 
        onClick={handleSave}
        disabled={isSaving}
        className="w-full py-4 text-sm tracking-widest text-black transition-all duration-300 rounded-xl bg-gold-500 hover:bg-gold-400 disabled:opacity-70 uppercase font-semibold mb-4"
      >
        {isSaving ? "Saving..." : "Save Preferences"}
      </button>

      <RecoveryCodeSettings />

      <button
        onClick={onLogout}
        className="w-full py-4 text-sm tracking-widest text-red-400 transition-all duration-300 rounded-xl border border-red-500/30 hover:bg-red-500/10 uppercase font-semibold md:hidden"
      >
        Logout
      </button>
    </div>
  );
}
