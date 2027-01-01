import { useState } from "react";
import { useResource } from "./useMusic";
import { sharing } from "../usage";

export function SharingControl() {
  const [enabled, setEnabled] = useState(sharing);
  return <label className="block mb-5 text-sm text-zinc-300">
    <input type="checkbox" checked={enabled} disabled={navigator.globalPrivacyControl === true}
      onChange={e => {
        localStorage.setItem("echo_usage", e.target.checked ? "on" : "off");
        setEnabled(e.target.checked);
      }} /> Share usage and error counts on this browser
    <span className="block text-xs mt-2 text-zinc-400">Playback timing, skips, mood and language counts help improve EchoMood. Daily counts use a coded identifier and expire after 35 days. No recordings or error text. Listening history and mix ratings are separate.</span>
  </label>;
}

const number = n => n == null ? "—" : n.toLocaleString();
const percent = (n, total) => total ? Math.round(n / total * 100) + "%" : "—";

function Ranking({ title, rows }) {
  const peak = Math.max(1, ...rows.map(row => row[1]));
  return <section className="ops-panel"><h3>{title}</h3>
    {!rows.length && <p>No events recorded</p>}
    {rows.map(([label, count]) => <div className="ops-row" key={label}>
      <span>{label}</span><b>{number(count)}</b>
      <meter min="0" max={peak} value={count} aria-label={label} />
    </div>)}
  </section>;
}

export default function Admin() {
  const [revision, refresh] = useState(0);
  const {data:d, error} = useResource("/admin/overview", revision);
  const days = Object.entries(d?.daily || {}).sort();
  const cards = d && [
    ["Active today", number(days.at(-1)?.[1]), "Signed-in accounts"],
    ["Active this week", number(d.active), "Last 7 days"],
    ["Returned this week", percent(d.returned,d.previous), d.returned+" of "+d.previous+" prior active accounts"],
    ["First playback", d.firstSeconds == null ? "—" : d.firstSeconds+"s", "Mean of "+d.samples+" page loads with playback"],
    ["Songs started", number(d.starts), "Confirmed player starts"],
    ["Early skips", percent(d.skips,d.starts), d.skips+" manual skips under 30s"],
    ["Playback failures", number(d.failed), "Includes failed lookups"],
    ...Object.entries(d.timings || {}).map(([id, value]) => [
      { songs: "First songs", home: "Complete home", startup: "Track startup" }[id],
      value.seconds == null ? "No samples" : value.seconds + "s",
      value.fast + " of " + value.samples + " within " + (id === "home" ? 5 : 2) + "s · mean above",
    ]),
    ["Rebuffer events", number(d.stalls || 0), "After playback started"],
    ["Matched records", number(d.size), (d.growth == null ? "No baseline" : (d.growth>=0?"+":"")+number(d.growth)+" since first sample")+" · "+d.removed+" unavailable removed"],
    ["YouTube searches", number(d.searches)+" / 90", "Today · Pacific time"],
    ["Other YouTube reads", number(d.reads)+" / 9,000", "Today · Pacific time"],
    ["Visitors without an account", number(d.events?.guest ?? 0), number(d.events?.guest_play ?? 0)+" played a song, last 7 days"],
    ["Sign-in screens seen", number(d.events?.door ?? 0), "Last 7 days"],
    ["New accounts", number(d.signups), number(d.firstPlays)+" heard a song on their first day"],
    ["Shared links opened", number(d.events?.link ?? 0), number(d.events?.mix_opened ?? 0)+" shared mixes loaded, last 7 days"],
    ["Database size", d.server?.databaseMb == null ? "—" : d.server.databaseMb+" MB", "The free Atlas plan stops at 512 MB"],
    ["Sign-up limits", !d.server ? "—" : d.server.addressPublic ? "Per visitor" : "Shared", !d.server ? "" : d.server.addressPublic
      ? "Server sees you as "+d.server.address+". If that isn't your own IP, limits are shared by everyone."
      : "Everyone shares 5 sign-ups an hour. Check AUTH_TRUSTED_PROXY_HOPS."],
  ];
  return <section className="ops" aria-label="Admin dashboard">
    <div className="room-title"><h1 className="section-title">Admin dashboard</h1>
      <button className="btn-secondary" onClick={()=>refresh(v=>v+1)}>Refresh</button></div>
    <p className="text-sm text-zinc-400">Last 7 UTC dates, including today. Return rate compares the preceding 7 dates. Usage starts at rollout and excludes opted-out browsers.</p>
    {error ? <p role="alert">{error}</p> : !d ? <p role="status">Loading metrics…</p> : <>
      <div className="ops-grid">{cards.map(([title,value,note])=><div className="ops-panel" key={title}>
        <h3>{title}</h3><strong>{value}</strong><p>{note}</p></div>)}</div>
      {d.quality && <section className="ops-panel catalog-health">
        <h3>Regional catalog · {number(d.quality.regional)} / {number(d.quality.target)}</h3>
        <progress aria-label="Regional catalog progress" value={d.quality.regional} max={d.quality.target} />
        <p>{number(d.quality.total)} unique videos across all languages. Checked for public embedding in India in the past 30 days. Actual playback can vary.</p>
        <p>{number(d.quality.duplicates)} possible alternate uploads · {number(d.quality.untagged)} without mood tags · {number(d.quality.missing)} missing artwork</p>
        <p>Snapshot {new Date(d.quality.at).toLocaleString()} · Videos can have multiple languages.</p>
        {d.inference?.stats && <p>Last metadata scan: {number(d.inference.stats.updated)} newly tagged, {number(d.inference.stats.uncertain || 0)} uncertain. Existing labels are preserved.</p>}
        <details><summary>Language coverage</summary>
          <table><thead><tr><th>Language</th><th>Videos</th><th>Mood tagged</th></tr></thead>
            <tbody>{[...d.quality.languages].sort((a,b)=>a[1]-b[1]).map(([lang,n,tagged]) =>
              <tr key={lang}><th scope="row">{lang}</th><td>{number(n)}</td><td>{percent(tagged,n)}</td></tr>)}</tbody>
          </table>
        </details>
      </section>}
      <div className="ops-grid ops-detail">
        <Ranking title="Daily active accounts" rows={days} />
        <Ranking title="Mix ratings" rows={["better","same","worse"].map(k=>[k,d.ratings[k]||0])} />
        <Ranking title="Most played moods" rows={d.moods} />
        <Ranking title="Top languages" rows={d.languages} />
        <Ranking title="Moods read or unclear" rows={["text","voice","face"].flatMap(k => [[k+" read", d.events?.["read."+k+".ok"]||0], [k+" unclear", d.events?.["read."+k+".unclear"]||0], [k+" corrected", d.events?.["read."+k+".corrected"]||0]])} />
        <Ranking title="Error reports" rows={d.errors} />
      </div>
    </>}
  </section>;
}
