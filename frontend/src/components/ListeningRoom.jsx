import { t } from "../i18n";
import { useResource } from "./useMusic";
import axios from "axios";
import { useEffect, useState } from "react";
import TrackRow from "./TrackRow";
import { toast } from "../toast";

const api = "http://localhost:5000/api";

function AlbumGrid({ albums, open, compact }) {
  return (
    <div className={compact ? "record-strip" : "record-grid"}>
      {albums.map(album => (
        <button key={album.id} className="record" onClick={() => open({ type: "album", id: album.id })}>
          <img loading="lazy" src={album.cover} alt="" />
          <strong>{album.name}</strong>
          <small>{album.artist}</small>
          {album.date && <small>{new Date(album.date).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}</small>}
        </button>
      ))}
    </div>
  );
}

export function DailyArtwork({ mix, onPlayTrack }) {
  if (!mix?.tracks?.length) return null;
  return (
    <button className="mix-sleeve" onClick={() => onPlayTrack(mix.tracks[0], mix.tracks)}>
      <span className="sleeve-art">
        {mix.tracks.slice(0, 3).reverse().map(track => <img src={track.cover_url} key={track.file_url} alt="" />)}
      </span>
      <span className="mix-caption"><b>▶ &nbsp; Daily mix</b><span>{mix.mood} · {mix.tracks.length} tracks</span></span>
    </button>
  );
}

export default function ListeningRoom({ onReleases, username, onPlayTrack, currentTrack, isLiked, toggleLike, mix, artistRequest }) {
  const [stack, setStack] = useState(() => artistRequest ? [{ type: "artist", name: artistRequest.name }] : []);
  const [revision, setRevision] = useState(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [artist, setArtist] = useState("");
  const page = stack.at(-1) || { type: "home" };
  const open = next => setStack(old => [...old, next]);
  const refresh = () => setRevision(value => value + 1);
  useEffect(() => {
    const played = () => setHistoryRevision(value => value + 1);
    window.addEventListener("trackPlayed", played);
    return () => window.removeEventListener("trackPlayed", played);
  }, []);
  useEffect(() => {
    if (!artistRequest && !stack.length) return;
    const element = document.getElementById("listening-room");
    element?.scrollIntoView({ block: "start" });
  }, [artistRequest, stack]);

  const history = useResource("/listening/history", historyRevision + revision);
  const weekly = useResource(page.type === "history" ? "/listening/weekly" : null, historyRevision + revision);
  const releases = useResource("/music/releases", revision);
  const path = page.type === "album" ? "/music/album/" + page.id :
    page.type === "artist" ? "/music/artist?" + new URLSearchParams(page.id ? { id: page.id } : { name: page.name }) : null;
  const detail = useResource(path, revision);
  const albums = releases.data?.albums || [];
  useEffect(() => { if (albums.length) onReleases?.(true); }, [albums.length, onReleases]);
  const recent = history.data?.tracks || [];
  const tracks = detail.data?.tracks || [];
  const active = page.type === "history" ? history : path ? detail : releases;
  const list = items => items.map((track, index) => (
    <TrackRow key={track.file_url + index} username={username} track={track} index={index}
      isActive={currentTrack?.file_url === track.file_url} isLiked={isLiked(track)}
      onToggleLike={toggleLike} onPlay={() => onPlayTrack(track, items)} />
  ));

  async function clear() {
    if (!window.confirm("Clear your listening history and remove it from future mixes?")) return;
    try {
      await axios.delete(api + "/listening/history");
      window.dispatchEvent(new Event("historyCleared"));
      refresh();
    } catch { toast.error("Couldn’t clear your history."); }
  }

  return (
    <section id="listening-room" className="room">
      <nav className="room-tabs" aria-label="Explore music">
        {Object.entries({home:"For you", releases:"New releases", artists:"Artists", history:"History"}).map(([type, title]) =>
          <button key={type} aria-pressed={type === page.type} onClick={() => setStack(type === "home" ? [] : [{ type }])}>{title}</button>)}
      </nav>
      {page.type === "home" && (
        <>
          {!!recent.length && <>
            <h2 className="section-title">Recently played</h2>
            <div className="recent-grid">{Array.from(new Map(recent.map(t => [t.file_url, t])).values()).slice(0, 6).map(track =>
              <button key={track.file_url} onClick={() => onPlayTrack(track, [track])}>
                <img src={track.cover_url || "/logo-small.png"} alt="" /><span><strong>{track.track_name}</strong><small>{track.artist_name}</small></span>
              </button>)}</div>
          </>}
          {!!mix?.tracks?.length && <div className="mix-line">
            <button onClick={() => open({ type: "mix" })}>Your daily mix ↗</button>
            <span>{mix.reason}</span>
          </div>}
        </>
      )}
      {(page.type === "home" || page.type === "releases") && <>
        <div className="room-title"><h2 className="section-title">{t("New releases")}</h2>
          {page.type === "home" && <button onClick={() => open({ type: "releases" })}>View all →</button>}
        </div>
        {page.type === "releases" && <p className="text-sm text-zinc-400 mb-4">Latest albums on India’s charts, sorted by release date</p>}
        <AlbumGrid albums={albums} open={open} compact={page.type === "home"} />
      </>}
      {page.type === "artists" && <>
        <form className="flex gap-2 mb-5" onSubmit={e => { e.preventDefault(); if (artist.trim()) open({ type:"artist", name:artist.trim() }); }}>
          <input className="input" value={artist} onChange={e => setArtist(e.target.value)} placeholder="Find an artist" aria-label="Artist name" />
          <button className="btn-primary">Find</button>
        </form>
        <div className="record-grid">{Array.from(new Map(albums.filter(a => a.artistId).map(a => [a.artistId,a])).values()).map(a =>
          <button className="record artist-record" key={a.artistId} onClick={() => open({ type:"artist", id:a.artistId })}>
            <img src={a.cover} alt="" /><strong>{a.artist}</strong>
          </button>)}</div>
      </>}
      {page.type === "history" && <>
        <div className="room-title"><h2 className="section-title">Listening history</h2>
          {!!recent.length && <button onClick={clear}>Clear history</button>}</div>
        {history.data && !recent.length && <p>Listen to a song for five seconds to see it here.</p>}
        {weekly.error && <p role="alert">{weekly.error} <button onClick={refresh}>Retry</button></p>}
        {weekly.data && recent.length > 0 && <WeeklyStats stats={weekly.data} />}
        {list(recent)}
      </>}
      {(path || page.type === "mix") && <button className="btn-ghost mb-4" onClick={() => setStack(old => old.slice(0,-1))}>← Back</button>}
      {page.type === "mix" && mix && <><h2 className="section-title">Your daily mix</h2>{list(mix.tracks)}</>}
      {path && detail.data && <>
        <div className="detail-lead">
          {(detail.data.cover || detail.data.albums?.[0]?.cover) && <img src={detail.data.cover || detail.data.albums[0].cover} alt="" />}
          <div><p className="eyebrow">{page.type} · {detail.data.date || detail.data.albums?.length + " albums"}</p>
            <h2>{detail.data.name}</h2>
            {detail.data.artist && <button className="text-gold-400" onClick={() => open({ type:"artist", id:detail.data.artistId, name:detail.data.artist })}>{detail.data.artist} ↗</button>}
            {!!tracks.length && <div><button className="btn-primary mt-3" onClick={() => onPlayTrack(tracks[0],tracks)}>▶ Play all</button></div>}
          </div>
        </div>
        {page.type === "artist" && <h3 className="section-title">Top songs</h3>}
        {list(tracks)}
        {!tracks.length && <p>No songs available here.</p>}
        {detail.data.albums && <><h3 className="section-title my-5">Albums & singles</h3><AlbumGrid albums={detail.data.albums} open={open} /></>}
      </>}
      {page.type !== "mix" && !active.data && <p role="status" className="text-zinc-400 py-4">{active.error || "Loading music…"} {active.error && <button onClick={refresh} className="text-gold-400">Retry</button>}</p>}
    </section>
  );
}

function WeeklyStats({ stats }) {
  const peak = Math.max(1, ...stats.days.map(d => d.plays));
  return <section className="weekly-stats" aria-label="Last seven days, UTC">
    <div>
      <h3>Last 7 days · UTC</h3>
      <strong>{stats.total} plays</strong>
      <small>{stats.previous} in the previous 7 days</small>
      <div className="play-bars">
        {stats.days.map(d => <div key={d.date} title={d.date + " · " + d.plays + " plays"}>
          <b>{d.plays}</b><i style={{height: (d.plays / peak * 46 + 2) + "px"}} />
          <span>{new Date(d.date).toLocaleDateString(undefined, {weekday:"short",timeZone:"UTC"})}</span>
        </div>)}
      </div>
    </div>
    {[["Top artists & channels", stats.artists], ["Most played moods", stats.moods]].map(([heading, items]) =>
      <div key={heading}><h3>{heading}</h3>
        {items.map(([label,count]) => <p key={label}><span title={label}>{label}</span><b>{count}</b></p>)}
        {!items.length && <small>No tagged plays this week.</small>}
      </div>)}
  </section>;
}
