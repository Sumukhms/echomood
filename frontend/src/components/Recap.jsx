import { useEffect, useState } from "react";
import axios from "axios";
import { MOODS } from "./moods";
import { t } from "../i18n";
import { drawRecapCard, shareImage } from "../shareCard";

const monthName = (month) => new Date(month + "-01T00:00").toLocaleDateString(undefined, { month: "long", year: "numeric" });
const mood = (id) => MOODS.find((m) => m.id === id) || { label: id[0].toUpperCase() + id.slice(1), emoji: "🎵" };
const WHEN = { morning: "In the morning", afternoon: "In the afternoon", evening: "In the evening", night: "At night", weekday: "On weekdays", weekend: "On weekends" };
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One month at a glance, patterns from the last 90 days, and a card to share. */
export default function Recap() {
  const [month, setMonth] = useState("");
  const [recap, setRecap] = useState(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [making, setMaking] = useState(false);

  useEffect(() => {
    const refresh = () => setVersion((n) => n + 1);
    window.addEventListener("moodLogged", refresh);
    return () => window.removeEventListener("moodLogged", refresh);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    axios.get("http://localhost:5000/api/recap", { params: { month, tz: -new Date().getTimezoneOffset() }, signal: controller.signal })
      .then(({ data }) => { setRecap(data); setFailed(false); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [month, version]);

  if (!recap) {
    return failed
      ? <p className="card p-4 text-sm text-zinc-300">Couldn&apos;t load your month. <button className="text-gold-400 underline" onClick={() => setVersion((n) => n + 1)}>{t("Try again")}</button></p>
      : <div className="h-40 rounded-2xl bg-white/5 animate-pulse" />;
  }
  const months = [...new Set([recap.month, ...recap.months])].sort().reverse();
  const rated = Object.values(recap.ratings).reduce((sum, n) => sum + n, 0);
  const top = recap.moods[0]?.[0];

  return (
    <section aria-label="Monthly recap" className="card-pad">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 className="section-title">Your month</h2>
        <select aria-label="Month" className="input w-auto py-2 text-sm bg-zinc-900" value={recap.month}
          onChange={(e) => { setMaking(false); setMonth(e.target.value); }}>
          {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
      </div>
      {failed && <p role="alert" className="mb-3 text-sm text-red-300">Couldn&apos;t load that month. Try again.</p>}

      {recap.check_ins + recap.plays === 0 ? <p className="text-sm text-zinc-400">Nothing here yet for {monthName(recap.month)}.</p> : <>
        <dl className="grid grid-cols-3 gap-3">
          {[["Days checked in", recap.days], ["Most often", top ? `${mood(top).emoji} ${t(mood(top).label)}` : "–"], ["Songs played", recap.plays]].map(([label, value]) => (
            <div key={label}><dt className="meta">{label}</dt><dd className="mt-1 text-xl sm:text-2xl font-bold text-white break-words">{value}</dd></div>
          ))}
        </dl>
        <ul className="mt-4 space-y-1.5 text-sm text-zinc-300">
          {rated > 0 && <li>You rated {plural(rated, "mix").replace("mixs", "mixes")} and felt better after {recap.ratings.better || 0}.</li>}
          {recap.helped.length > 0 && <li>Artists in mixes you felt better after: {recap.helped.join(", ")}.</li>}
          {recap.artists.length > 0 && <li>Most played: {recap.artists.join(", ")}.</li>}
        </ul>
        {making ? <RecapCard key={recap.month} recap={recap} title={monthName(recap.month)} onClose={() => setMaking(false)} />
          : <button type="button" className="btn-secondary mt-4 px-4 py-2" onClick={() => setMaking(true)}>Make a card to share</button>}
      </>}

      {recap.patterns.length > 0 && (
        <div className="mt-5 pt-4 border-t border-white/10">
          <h3 className="text-sm font-semibold text-white mb-2">Patterns, last 90 days</h3>
          <ul className="space-y-1.5 text-sm text-zinc-300">
            {recap.patterns.map(({ when, mood: id, count, total }) => (
              <li key={when}>{mood(id).emoji} {WHEN[when]}, you most often feel {mood(id).label.toLowerCase()} ({count} of {total} check-ins).</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function RecapCard({ recap, title, onClose }) {
  const [showMoods, setShowMoods] = useState(false);
  const [card, setCard] = useState(null);
  useEffect(() => {
    let live = true;
    let url;
    drawRecapCard({ ...recap, title, moods: showMoods ? recap.moods : [] }).then((blob) => {
      if (!live || !blob) return;
      url = URL.createObjectURL(blob);
      setCard({ blob, url });
    });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [recap, title, showMoods]);

  return (
    <div className="mt-4 pt-4 border-t border-white/10 flex flex-col sm:flex-row gap-5 animate-fade-in">
      {card ? <img src={card.url} alt={`Your ${title} card`} className="w-56 rounded-xl border border-white/10" /> : <div className="w-56 aspect-[4/5] rounded-xl bg-white/5" />}
      <div className="space-y-4 text-sm text-zinc-300">
        <p>This is exactly what people will see.</p>
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-1 accent-gold-500" checked={showMoods} onChange={(e) => setShowMoods(e.target.checked)} />
          <span>Show my moods on the card</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary px-4 py-2" disabled={!card}
            onClick={() => shareImage(card.blob, "echomood-recap.jpg", `My ${title} on EchoMood`, window.location.origin)}>Share</button>
          <button type="button" className="btn-ghost px-4 py-2" onClick={onClose}>{t("Cancel")}</button>
        </div>
      </div>
    </div>
  );
}
