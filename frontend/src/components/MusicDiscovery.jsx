import { LANGUAGES } from "./languages";
import { useEffect, useState } from "react";
import axios from "axios";
import { MOODS } from "./moods";
import { toast } from "../toast";

export function PlaylistImport() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError("");
    try {
      const { data } = await axios.post("http://localhost:5000/api/playlists/import_youtube", payload);
      form.reset();
      toast.success(`Imported ${data.count} tracks into ${payload.name}`);
      window.dispatchEvent(new Event("libraryUpdate"));
    } catch (err) {
      setError(err.response?.data?.message || "Import failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="card mb-5 p-4">
      <summary className="cursor-pointer font-semibold text-gold-400">Import a YouTube playlist</summary>
      <p className="my-3 text-sm text-zinc-400">
        Paste a public playlist link. EchoMood checks the first 200 entries and saves playable video links.
        Choose a mood to prioritize these songs in Library DJ.
      </p>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
        <input className="input sm:col-span-2" name="url" type="url" required aria-label="YouTube playlist link" placeholder="https://www.youtube.com/playlist?list=…" />
        <input className="input" name="name" required maxLength={100} aria-label="Playlist name" placeholder="Playlist name" />
        <select className="input bg-zinc-900" name="mood" aria-label="Playlist mood">
          <option value="">Any mood</option>
          {MOODS.map(({ id, label }) => <option value={id} key={id}>{label}</option>)}
        </select>
        <button className="btn-primary justify-self-start" disabled={busy}>{busy ? "Importing…" : "Import playlist"}</button>
      </form>
      {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
    </details>
  );
}

export function SongCatalog({ renderTrack, onPlayTrack }) {
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState([]);
  const [tracks, setTracks] = useState([]);
  const [total, setTotal] = useState(0);
  const [cursor, setCursor] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [request, setRequest] = useState({ q: "", after: "" });

  useEffect(() => {
    const controller = new AbortController();
    axios.get("http://localhost:5000/api/library/discover", { params: request, signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setTracks(previous => request.after ? [...previous, ...data.tracks] : data.tracks);
        setTotal(data.total);
        setCursor(data.next_cursor);
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [request]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || q === request.q) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { data } = await axios.get("http://localhost:5000/api/library/discover", {
          params: { q, language: request.language || "", suggest: 1 }, signal: controller.signal,
        });
        if (!controller.signal.aborted) setSuggestions(data.tracks);
      } catch { /* The search button still works without suggestions. */ }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, request]);

  function load(q, after = "", language = request.language || "") {
    setBusy(true);
    setError(false);
    if (!after) {
      setTracks([]);
      setCursor(null);
    }
    setSuggestions([]);
    setRequest({ q, after, language });
  }

  return (
    <section>
      <form className="flex flex-wrap gap-2 mb-5" onSubmit={event => { event.preventDefault(); load(query.trim()); }}>
        <select aria-label="Catalog language" className="input bg-zinc-900 w-full sm:w-auto" value={request.language || ""}
          onChange={event => load(query.trim(), "", event.target.value)}>
          <option value="">All languages</option>
          {LANGUAGES.map(language => <option key={language}>{language}</option>)}
        </select>
        <datalist id="catalog-options">
          {suggestions.map(t => <option key={t.video_id} value={t.track_name}>{t.artist_name}</option>)}
        </datalist>
        <input list="catalog-options" className="input min-w-0 flex-1" type="search" placeholder="Song or artist" aria-label="Search catalog" maxLength={120} value={query} onChange={event => { setSuggestions([]); setQuery(event.target.value); }} />
        <button className="btn-primary">Search</button>
        {request.q && <button type="button" className="btn-secondary" onClick={() => { setQuery(""); load(""); }}>Clear</button>}
      </form>
      {tracks.length > 0 && (
        <>
          <div className="flex justify-between items-center mb-4">
            <span className="meta">{tracks.length} of {total.toLocaleString()} songs</span>
            <button className="btn-secondary" onClick={() => onPlayTrack(tracks[0], tracks)}>Play all</button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {tracks.map((track, index) => renderTrack(track, tracks, index))}
          </div>
        </>
      )}
      <div className="mt-5 text-sm text-zinc-400" aria-live="polite">
        {busy ? "Loading songs…" : error ? (
          <button className="btn-secondary" onClick={() => load(request.q, request.after)}>Retry loading songs</button>
        ) : cursor ? (
          <button className="btn-secondary" onClick={() => load(request.q, cursor)}>Load more songs</button>
        ) : !tracks.length && (request.q || request.language ? "No matches. Try another song or artist." :
          "Songs appear here as EchoMood matches home recommendations to YouTube. You can also import a playlist under Playlists.")}
      </div>
    </section>
  );
}
