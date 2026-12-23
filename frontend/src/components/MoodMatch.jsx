import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { MOODS } from "./moods";
import { LANGUAGES } from "./languages";
import { t } from "../i18n";
import { shareOrCopy } from "../toast";

const api = "http://localhost:5000/api/match";
const lastKey = (username) => `echomood_match_${username}`;
const mood = (id) => MOODS.find((m) => m.id === id) || { label: id, emoji: "🎵" };
const matchLink = (id) => `${window.location.origin}/match/${id}`;

function MoodPicker({ value, onChange }) {
  return (
    <div role="group" aria-label="Moods" className="flex flex-wrap gap-2">
      {MOODS.map(({ id, label, emoji }) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
          className={`chip ${value === id ? "chip-active" : ""}`}>{emoji} {t(label)}</button>
      ))}
    </div>
  );
}

/**
 * Mood Match. `id` is null to start one, or the id from a /match/<id> link.
 * Each person chooses the mood they share; nothing is taken from anyone's Journal.
 */
export default function MoodMatch({ id: openedId, username, languages, onPlay, onClose }) {
  const [id, setId] = useState(openedId);
  const [match, setMatch] = useState(null);
  const [picked, setPicked] = useState(null);
  const [chosen, setChosen] = useState(() => languages.slice(0, 5));
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [last] = useState(() => (username && !openedId ? localStorage.getItem(lastKey(username)) : null));

  const load = useCallback(async (key, signal) => {
    try {
      const { data } = await axios.get(`${api}/${encodeURIComponent(key)}`, { signal });
      setMatch(data);
      setError("");
    } catch (err) {
      if (signal?.aborted) return;
      setError(err.response?.data?.message || "Couldn't open this Mood Match. The server may be waking up.");
    }
  }, []);

  useEffect(() => {
    if (!openedId) return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the reply
    load(openedId, controller.signal);
    return () => controller.abort();
  }, [openedId, load]);

  const send = async (request) => {
    setBusy(true);
    setError("");
    try {
      return (await request()).data;
    } catch (err) {
      setError(err.response?.data?.message || "That didn't work. Try again.");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    const data = await send(() => axios.post(api, { mood: picked, languages }));
    if (!data) return;
    localStorage.setItem(lastKey(username), data.id);
    setId(data.id);
    setMatch({ waiting: true, owner: username });
  };

  const answer = async () => {
    const data = await send(() => axios.post(`${api}/${encodeURIComponent(id)}/answer`, { mood: picked, languages: chosen, name: username || name }));
    if (data) setMatch(data);
  };

  const mine = !!username && match?.owner === username;
  const invite = () => shareOrCopy({ title: "Mood Match on EchoMood", text: "Tell me how you feel and we'll get a mix that meets in the middle", url: matchLink(id) });

  return (
    <section aria-label="Mood Match" className="card-pad animate-fade-in">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="eyebrow mb-1">Mood Match</p>
          <h2 className="text-2xl font-bold text-white">
            {!id ? "Meet a friend in the middle"
              : !match ? "Opening…"
              : !match.waiting ? `${match.owner} and ${match.name}`
              : mine ? "Waiting for your friend" : `${match.owner} wants to match moods`}
          </h2>
        </div>
        <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white p-1" aria-label="Close Mood Match">✕</button>
      </div>

      {!id && (
        <div className="mt-4 space-y-4 text-sm text-zinc-300">
          <p>Pick your mood and send the link. When your friend picks theirs, you both get one mix between the two.</p>
          <MoodPicker value={picked} onChange={setPicked} />
          <p className="meta">Whoever answers the link sees your username and this mood, but only after sharing theirs. It disappears after 7 days.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary px-5 py-2.5" disabled={!picked || busy} onClick={start}>{busy ? "Creating…" : "Create link"}</button>
            {last && <button type="button" className="btn-secondary px-5 py-2.5" onClick={() => { setId(last); load(last); }}>Open my last match</button>}
          </div>
        </div>
      )}

      {id && match?.waiting && mine && (
        <div className="mt-4 space-y-4 text-sm text-zinc-300">
          <p className="break-all">{matchLink(id)}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary px-5 py-2.5" onClick={invite}>Send link</button>
            <button type="button" className="btn-secondary px-5 py-2.5" onClick={() => load(id)}>Check for an answer</button>
          </div>
        </div>
      )}

      {id && match?.waiting && !mine && (
        <div className="mt-4 space-y-4 text-sm text-zinc-300">
          <p>{t("How do you feel?")}</p>
          <MoodPicker value={picked} onChange={setPicked} />
          <details>
            <summary className="cursor-pointer">{t("Songs in")}: {chosen.join(", ") || "any language"}</summary>
            <div className="mt-3 flex flex-wrap gap-2">
              {LANGUAGES.map((language) => (
                <button key={language} type="button" aria-pressed={chosen.includes(language)} className={`chip ${chosen.includes(language) ? "chip-active" : ""}`}
                  onClick={() => setChosen(chosen.includes(language) ? chosen.filter((l) => l !== language) : [...chosen, language].slice(-5))}>{language}</button>
              ))}
            </div>
          </details>
          {!username && (
            <label className="label block">Your first name (optional)
              <input className="input mt-1" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" />
            </label>
          )}
          <p className="meta">{match.owner} will see this mood and {username ? "your username" : "the name you type"}.</p>
          <button type="button" className="btn-primary px-5 py-2.5" disabled={!picked || busy} onClick={answer}>{busy ? "Mixing…" : "Match our moods"}</button>
        </div>
      )}

      {match && !match.waiting && (
        <div className="mt-4 text-sm text-zinc-300">
          <p className="text-base">
            {mood(match.mood).emoji} {match.owner}: <strong className="text-white">{t(mood(match.mood).label)}</strong>
            {" · "}{mood(match.their_mood).emoji} {match.name}: <strong className="text-white">{t(mood(match.their_mood).label)}</strong>
          </p>
          <p className="mt-2">Your mix: {match.middle.map((m) => `${mood(m).emoji} ${t(mood(m).label)}`).join(" and ")} · {match.tracks.length} songs</p>
          <button type="button" className="btn-primary px-6 py-2.5 mt-4" onClick={() => onPlay(match.tracks[0], match.tracks)}>▶ Play our mix</button>
        </div>
      )}

      {error && <p role="alert" className="mt-4 text-sm text-red-300">{error}
        {id && !match && !error.includes("expired") && <button type="button" className="btn-secondary ml-3 px-3 py-1.5 text-xs" onClick={() => load(id)}>{t("Try again")}</button>}</p>}
    </section>
  );
}
